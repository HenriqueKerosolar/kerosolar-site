import { NextRequest, NextResponse } from "next/server";
import { enviarEmail, type SmtpConfig } from "@lib/email-smtp";
import { company } from "@/lib/site";

// 📧 Proposta (PDF) por e-mail ao CLIENTE, pedida pelo CRM (dono, 30/11/2026: "o cliente pediu para eu enviar
// para e-mail também"). O Railway (CRM) não manda SMTP; o site manda pelo SMTP da KeroSolar.
// SÓ o CRM chama: header x-relay-key = CRM_WEBCHAT_API_KEY (sem a chave → 401; não é endpoint público).

export const runtime = "nodejs";

function smtp(): SmtpConfig | null {
  const host = process.env.SMTP_HOST?.trim();
  const user = process.env.SMTP_USER?.trim();
  if (!host || !user || !process.env.SMTP_PASS) return null;
  const port = parseInt(process.env.SMTP_PORT || "465", 10);
  return {
    host, port, secure: port === 465, user, pass: process.env.SMTP_PASS,
    from: process.env.SMTP_FROM?.trim() || `KeroSolar <${user}>`,
    heloName: "kerosolar-site", timeoutMs: 20000,
  };
}

const esc = (v: unknown) =>
  String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const MAX_PDF = 8 * 1024 * 1024;

export async function POST(req: NextRequest) {
  const chave = process.env.CRM_WEBCHAT_API_KEY;
  if (!chave || req.headers.get("x-relay-key") !== chave) return NextResponse.json({ ok: false, error: "não autorizado" }, { status: 401 });
  const cfg = smtp();
  if (!cfg) return NextResponse.json({ ok: false, error: "SMTP não configurado" }, { status: 500 });

  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const to = typeof body.to === "string" ? body.to.trim() : "";
  if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(to)) return NextResponse.json({ ok: false, error: "e-mail inválido" }, { status: 400 });
  const nome = typeof body.nome === "string" ? body.nome.replace(/[\r\n]+/g, " ").trim().slice(0, 80) : "";
  const mensagem = typeof body.mensagem === "string" ? body.mensagem.trim().slice(0, 3000) : "";
  const arq = body.arquivo as { filename?: unknown; base64?: unknown } | undefined;
  const filename = typeof arq?.filename === "string" ? arq.filename.replace(/[\r\n"\\/]+/g, "").slice(0, 100) || "Proposta-KeroSolar.pdf" : "Proposta-KeroSolar.pdf";
  const pdf = typeof arq?.base64 === "string" ? Buffer.from(arq.base64, "base64") : null;
  if (!pdf || pdf.length < 100 || pdf.length > MAX_PDF || pdf.subarray(0, 4).toString() !== "%PDF") {
    return NextResponse.json({ ok: false, error: "PDF ausente ou inválido" }, { status: 400 });
  }

  const primeiro = (nome.split(/\s+/)[0] || "").replace(/[^\p{L}'-]/gu, "");
  const ola = primeiro ? `Olá, ${primeiro}!` : "Olá!";
  const corpo = mensagem || "Segue em anexo a sua proposta de energia solar da KeroSolar. No PDF estão os equipamentos, a economia, as formas de pagamento e as garantias.";
  const wa = company.whatsapp;
  const text = `${ola}\n\n${corpo}\n\nQualquer dúvida, é só responder este e-mail ou chamar no WhatsApp: ${wa}\n\nKeroSolar — Energia e Tecnologia\n`;
  const html = `<div style="font-family:Arial,sans-serif;font-size:15px;color:#222;max-width:560px;line-height:1.5">
<p>${esc(ola)}</p>
<p>${esc(corpo).replace(/\n/g, "<br>")}</p>
<p>Qualquer dúvida, é só responder este e-mail ou chamar a gente no WhatsApp:</p>
<p><a href="${esc(wa)}" style="display:inline-block;background:#25D366;color:#fff;text-decoration:none;padding:12px 22px;border-radius:8px;font-weight:bold">Falar no WhatsApp</a></p>
<p style="color:#666;font-size:13px;margin-top:24px">KeroSolar — Energia e Tecnologia${company.phone ? `<br>${esc(company.phone)}` : ""}</p>
</div>`;
  try {
    const r = await enviarEmail(cfg, {
      to, subject: "Sua proposta de energia solar — KeroSolar", text, html, replyTo: cfg.from,
      attachments: [{ filename, content: new Uint8Array(pdf), contentType: "application/pdf" }],
    });
    return NextResponse.json({ ok: true, messageId: r.messageId });
  } catch (e) {
    console.error("[proposta-email] falhou:", e instanceof Error ? e.message : e);
    return NextResponse.json({ ok: false, error: "o servidor de e-mail recusou o envio" }, { status: 502 });
  }
}
