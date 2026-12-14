// Título, resumo e achados vêm de terceiros (o PR) ou do modelo. No texto simples,
// `<` e `>` são a marcação de link e de menção do Google Chat (`<users/all>`
// notificaria o espaço inteiro); nos campos do card, que aceitam um pouco de HTML,
// eles viram entidades. Só os links e botões montados aqui apontam para fora, e só
// para o GitHub.
export function plain(text, max = 300) {
  return String(text ?? "").replaceAll("<", "‹").replaceAll(">", "›").replaceAll("|", "¦").slice(0, max);
}

function html(text, max = 300) {
  const value = String(text ?? "").replace(/\s+/g, " ").trim();
  const cut = value.length > max ? `${value.slice(0, max - 1)}…` : value;
  return cut.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

const GITHUB_URL = /^https:\/\/github\.com\/[\w./#=-]+$/;
const isGithub = (url) => GITHUB_URL.test(url ?? "");
const link = (url, label) => (isGithub(url) ? `<${url}|${plain(label)}>` : plain(label));

export function chatText({ key, url, title, line, reviewUrl }) {
  const pr = link(url, key);
  const review = reviewUrl ? `\n${link(reviewUrl, "abrir o review")}` : "";
  return `${pr} — ${plain(title)}\n${plain(line)}${review}`;
}

const VERDICT = {
  approve: "✅ approve",
  comment: "💬 comment",
  request_changes: "🔴 request changes",
};
const SEVERITY_ICON = { critical: "🔴", major: "🟠", nit: "🟡" };

// Primeira frase depois do título "Veredito" do resumo, sem o token do veredito,
// que o card já mostra.
export function verdictLine(summary) {
  const match = /#+\s*Veredito\s*\n+([^\n]+)/i.exec(String(summary ?? ""));
  return match ? match[1].replace(/^(APPROVE|COMMENT|REQUEST_CHANGES)\.?\s*/, "").trim() : "";
}

export function topFindings(findings, max = 3) {
  const order = { critical: 0, major: 1, nit: 2 };
  return [...(findings ?? [])]
    .sort((a, b) => (order[a.severity] ?? 9) - (order[b.severity] ?? 9))
    .slice(0, max)
    .map((f) => ({ severity: f.severity, where: `${f.path}:${f.line}`, text: String(f.body ?? "").split("\n")[0].replace(/^[🔴🟠🟡🟣]\s*/u, "") }));
}

function formatDuration(ms) {
  if (!ms) {
    return null;
  }
  const min = Math.floor(ms / 60_000);
  const sec = Math.round((ms % 60_000) / 1000);
  return min ? `${min} min ${sec} s` : `${sec} s`;
}

const field = (topLabel, text, icon) => ({ decoratedText: { topLabel, text, ...(icon ? { startIcon: { materialIcon: { name: icon } } } : {}) } });

// Card do Google Chat (cardsV2) com `text` de reserva para a notificação do celular.
export function chatCard({ key, url, title, author, outcome, verdict, findingsLabel, headSha, usage, reviewUrl, summary, findings, error }) {
  const fields = [];
  if (verdict) {
    fields.push(field("Veredito", html(VERDICT[verdict] ?? verdict), "gavel"));
  }
  fields.push(field("Resultado", html(outcome), "send"));
  if (findingsLabel) {
    fields.push(field("Achados", html(findingsLabel), "bug_report"));
  }
  if (author) {
    fields.push(field("Autor", html(author), "person"));
  }
  if (headSha) {
    fields.push(field("Commit revisado", html(headSha.slice(0, 7)), "commit"));
  }
  const run = [formatDuration(usage?.durationMs), usage?.costUsd != null ? `US$ ${usage.costUsd.toFixed(2)}` : null].filter(Boolean).join(" · ");
  if (run) {
    fields.push(field("Review", html(run), "timer"));
  }

  const sections = [{ widgets: fields }];
  const why = error ? `<b>Erro:</b> ${html(error, 400)}` : html(verdictLine(summary), 400);
  if (why) {
    sections.push({ header: error ? "O que aconteceu" : "Resumo", widgets: [{ textParagraph: { text: why } }] });
  }
  const top = topFindings(findings);
  if (top.length) {
    sections.push({
      header: "Principais achados",
      widgets: top.map((f) => ({ textParagraph: { text: `${SEVERITY_ICON[f.severity] ?? "•"} <b>${html(f.where, 120)}</b><br>${html(f.text, 220)}` } })),
    });
  }
  const buttons = [
    isGithub(url) && { text: "Abrir PR", onClick: { openLink: { url } } },
    isGithub(reviewUrl) && { text: "Abrir review", onClick: { openLink: { url: reviewUrl } } },
  ].filter(Boolean);
  if (buttons.length) {
    sections.push({ widgets: [{ buttonList: { buttons } }] });
  }

  return {
    text: chatText({ key, url, title, line: [outcome, verdict, findingsLabel].filter(Boolean).join(" · ") }),
    cardsV2: [{
      cardId: `pr-reviewer-${String(key).replace(/[^\w-]/g, "-")}`,
      card: {
        header: { title: html(key, 120), subtitle: html(title, 120), imageUrl: "https://github.githubassets.com/favicons/favicon.png", imageType: "CIRCLE" },
        sections,
      },
    }],
  };
}

// Falha no envio não derruba o daemon: a notificação do macOS e o log seguem.
export async function sendChat(webhook, message, log) {
  if (!webhook) {
    return;
  }
  const payload = typeof message === "string" ? { text: message } : message;
  try {
    const res = await fetch(webhook, {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=UTF-8" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      log(`Google Chat respondeu ${res.status}`);
    }
  } catch (error) {
    log(`Google Chat falhou: ${error.name}`);
  }
}
