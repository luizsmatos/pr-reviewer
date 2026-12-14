// Título e mensagens vêm de terceiros: `<` e `>` são a marcação de link e de
// menção do Google Chat (`<users/all>` notificaria o espaço inteiro), então
// saem trocados antes de entrar no texto. Só os links montados aqui usam `<…>`.
export function plain(text) {
  return String(text ?? "").replaceAll("<", "‹").replaceAll(">", "›").replaceAll("|", "¦").slice(0, 300);
}

const link = (url, label) => (/^https:\/\/github\.com\/[\w./#=-]+$/.test(url ?? "") ? `<${url}|${plain(label)}>` : plain(label));

export function chatText({ key, url, title, line, reviewUrl }) {
  const pr = link(url, key);
  const review = reviewUrl ? `\n${link(reviewUrl, "abrir o review")}` : "";
  return `${pr} — ${plain(title)}\n${plain(line)}${review}`;
}

// Falha no envio não derruba o daemon: a notificação do macOS e o log seguem.
export async function sendChat(webhook, text, log) {
  if (!webhook) {
    return;
  }
  try {
    const res = await fetch(webhook, {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=UTF-8" },
      body: JSON.stringify({ text }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      log(`Google Chat respondeu ${res.status}`);
    }
  } catch (error) {
    log(`Google Chat falhou: ${error.name}`);
  }
}
