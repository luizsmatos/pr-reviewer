import { execFileSync } from "node:child_process";

export function run(bin, args, options = {}) {
  return execFileSync(bin, args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["pipe", "pipe", "pipe"], ...options });
}

const REF_RE = /^(?:https:\/\/github\.com\/)?([\w.-]+)\/([\w.-]+)(?:\/pull\/|#)(\d+)/;

export function parsePrRef(ref, allowedOrgs) {
  const match = REF_RE.exec(String(ref ?? "").trim());
  if (!match || (allowedOrgs && !allowedOrgs.includes(match[1]))) {
    return null;
  }
  const [, org, repo, pr] = match;
  return { org, repo, pr: Number(pr), key: `${org}/${repo}#${pr}` };
}

// review-requested:@me cobre pedido direto e pedido a um time seu.
export function pollRequested({ run: exec = run, config }) {
  const out = exec(config.ghBin, [
    "search",
    "prs",
    "--review-requested=@me",
    "--state=open",
    ...config.allowedOrgs.flatMap((org) => ["--owner", org]),
    "--json",
    "number,repository,title,url,author,isDraft",
    "--limit",
    "100",
  ]);
  return JSON.parse(out)
    .filter((pr) => !pr.isDraft)
    .map((pr) => ({
      key: `${pr.repository.nameWithOwner}#${pr.number}`,
      url: pr.url,
      title: pr.title,
      author: pr.author?.login ?? null,
    }));
}

export function fetchLogin({ run: exec = run, config }) {
  return exec(config.ghBin, ["api", "user", "--jq", ".login"]).trim();
}

const OPINIONS = new Set(["APPROVED", "CHANGES_REQUESTED", "DISMISSED"]);

// Vale o último parecer de cada pessoa (comentário solto não desfaz um pedido de
// mudança). O pedido só segura o PR enquanto o head é o commit em que foi feito:
// o GitHub mantém CHANGES_REQUESTED depois do push de correção, e aí a espera
// nunca acabaria. O pedido do próprio daemon não conta: o re-pedido de review
// depois dele é o sinal para revisar de novo.
export function blockingReviewer(reviews, headSha, me) {
  const latest = new Map();
  for (const review of reviews) {
    if (OPINIONS.has(review.state)) {
      latest.set(review.user, review);
    }
  }
  const blocking = [...latest.values()].find((r) => r.state === "CHANGES_REQUESTED" && r.user !== me && r.commit_id === headSha);
  return blocking?.user ?? null;
}

// gh falhando ou PR fechado vira "ninguém segura": o review segue e decide.
export function fetchBlocker({ run: exec = run, config, slug, pr, login }) {
  try {
    const info = JSON.parse(exec(config.ghBin, ["pr", "view", String(pr), "-R", slug, "--json", "state,headRefOid"]));
    if (info.state !== "OPEN") {
      return null;
    }
    const out = exec(config.ghBin, ["api", "--paginate", `repos/${slug}/pulls/${pr}/reviews`, "--jq", ".[] | {user: .user.login, state, commit_id}"]);
    const reviews = out.split("\n").filter(Boolean).map((line) => JSON.parse(line));
    return blockingReviewer(reviews, info.headRefOid, login());
  } catch {
    return null;
  }
}

// Sem checks (ou gh falhando) vira lista vazia: o ciGate espera a carência e revisa.
export function fetchChecks({ run: exec = run, config, slug, pr }) {
  try {
    return JSON.parse(exec(config.ghBin, ["pr", "checks", String(pr), "-R", slug, "--json", "bucket"]));
  } catch {
    return [];
  }
}

const NO_CHECKS_GRACE_MIN = 5;

// ready: CI terminou (passou ou falhou); wait: algo pendente ou nenhum check
// apareceu ainda depois do push; timeout: esperou demais, revisa assim mesmo.
export function ciGate(checks, waitingSince, now, maxWaitMin) {
  const waitedMin = waitingSince ? (Date.parse(now) - Date.parse(waitingSince)) / 60_000 : 0;
  const pending = checks.filter((c) => c.bucket === "pending").length;
  if (checks.length > 0 && pending === 0) {
    return { decision: "ready", pending, waitedMin };
  }
  if (waitedMin >= maxWaitMin || (checks.length === 0 && waitedMin >= NO_CHECKS_GRACE_MIN)) {
    return { decision: "timeout", pending, waitedMin };
  }
  return { decision: "wait", pending, waitedMin };
}
