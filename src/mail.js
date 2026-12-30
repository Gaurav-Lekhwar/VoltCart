export async function sendMail(email, subject, textContent) {
  const key = process.env.BREVO_API_KEY;
  const sender = process.env.BREVO_SENDER_EMAIL;
  if (!key || !sender) return "unavailable";
  try {
    const response = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(5000),
      headers: { "api-key": key, "Content-Type": "application/json" },
      body: JSON.stringify({
        sender: { name: "VoltCart", email: sender },
        to: [{ email: email }],
        subject, textContent,
      }),
    });
    if (response.ok) return "sent";
  } catch {
    // Never log credentials or message contents.
  }
  return "unavailable";
}
