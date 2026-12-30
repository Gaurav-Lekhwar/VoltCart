const form = document.getElementById("account-form");
const nameInput = document.getElementById("name");
const email = document.getElementById("email");
const password = document.getElementById("password");
const toggle = document.getElementById("toggle");
const switchMode = document.getElementById("switch");
const heading = document.getElementById("heading");
const description = document.getElementById("description");
const message = document.getElementById("message");
const action = document.getElementById("action");
const logout = document.getElementById("logout");
const verification = document.getElementById("verification");
const retry = document.getElementById("retry");
const profile = document.getElementById("profile");
const profileName = document.getElementById("profile-name");
const address = document.getElementById("address");
let accountEmail = "";
let registering = false;

function showMessage(text, error = false) {
  message.textContent = text;
  message.hidden = !text;
  message.classList.toggle("error", error);
}

function showPassword(visible) {
  password.type = visible ? "text" : "password";
  toggle.setAttribute("aria-label", visible ? "Hide password" : "Show password");
  document.getElementById("slash").setAttribute("visibility", visible ? "visible" : "hidden");
}

function showForm(createAccount) {
  profile.hidden = true;
  accountEmail = "";
  document.getElementById("profile-form").reset();
  verification.hidden = true;
  verification.reset();
  registering = createAccount;
  document.getElementById("forgot").hidden = registering;
  showMessage("");
  form.hidden = false;
  logout.hidden = true;
  heading.textContent = registering ? "Create account" : "Welcome back";
  description.textContent = registering ? "Enter your details to join VoltCart." : "Sign in to your VoltCart account.";
  document.getElementById("name-row").hidden = !registering;
  nameInput.required = registering;
  password.value = "";
  showPassword(false);
  password.minLength = registering ? 12 : 1;
  password.autocomplete = registering ? "new-password" : "current-password";
  document.getElementById("hint").hidden = !registering;
  action.textContent = registering ? "Create account" : "Sign in";
  document.getElementById("prompt").textContent = registering ? "Already have an account?" : "New to VoltCart?";
  switchMode.textContent = registering ? "Sign in" : "Create account";
}

function returnToStore() {
  const params = new URLSearchParams(location.search);
  const sku = params.get("sku");
  if (sku && /^[A-Z0-9_-]{1,64}$/.test(sku)) {
    location.replace("/product.html?sku=" + sku);
  } else {
    location.replace(params.get("from") === "cart" ? "/cart.html" : "/");
  }
}

function showAccount(user) {
  form.reset();
  form.hidden = true;
  showMessage("");
  heading.textContent = "Welcome, " + user.name;
  description.textContent = "Signed in as " + user.email;
  accountEmail = user.email;
  profile.hidden = false;
  profileName.value = user.name;
  address.value = user.address || "";
  logout.hidden = false;
  verification.hidden = user.email_verified;
  if (!user.email_verified) showMessage("Verify your email before checkout. Codes expire in 10 minutes.");
}

async function request(path, options = {}) {
  const response = await fetch("/api/v1/auth/" + path, {
    ...options,
    signal: AbortSignal.timeout(10000),
  });
  if (response.status === 204 || (path === "me" && response.status === 401)) return null;

  const data = await response.json();
  if (!response.ok) throw new Error(data.error.message);
  return data;
}

async function post(path, body) {
  // Login changes the session, so always get a token for the current cookie.
  const { csrfToken } = await request("csrf");
  return request(path, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-CSRF-Token": csrfToken },
    body: JSON.stringify(body),
  });
}

async function checkSession() {
  retry.hidden = true;
  showMessage("Checking your session…");
  try {
    const account = await request("me");
    if (account) showAccount(account.user);
    else showForm(false);
  } catch {
    showMessage("Could not check your session. Please try again.", true);
    retry.hidden = false;
  }
}

toggle.onclick = () => showPassword(password.type === "password");
switchMode.onclick = () => {
  showForm(!registering);
  if (registering) nameInput.focus();
  else email.focus();
};

form.onsubmit = async (event) => {
  event.preventDefault();
  const body = { email: email.value.trim(), password: password.value };
  if (registering) body.name = nameInput.value.trim();

  showMessage("");
  form.inert = true;
  action.textContent = registering ? "Creating account…" : "Signing in…";
  try {
    if (registering) {
      const result = await post("register", body);
      showForm(false);
      showMessage(result.verification === "sent" ? "Check your inbox and sign in to enter the code." : "Account created. Sign in to request a code when email delivery is available.");
    } else {
      const account = await post("login", body);
      if (account.user.email_verified) returnToStore();
      else await checkSession();
    }
  } catch (error) {
    showMessage(error.name === "Error" ? error.message : "Could not connect. Please try again.", true);
  } finally {
    form.inert = false;
    action.textContent = registering ? "Create account" : "Sign in";
  }
};

logout.onclick = async () => {
  logout.disabled = true;
  logout.textContent = "Signing out…";
  try {
    await post("logout", {});
    showForm(false);
    showMessage("You’ve signed out.");
  } catch {
    showMessage("Could not confirm sign-out. Please try again.", true);
  } finally {
    logout.disabled = false;
    logout.textContent = "Sign out";
  }
};

retry.onclick = checkSession;
async function handleCode(resend) {
  verification.inert = true;
  try {
    const result = resend ? await post("resend-otp", {}) :
      await post("verify-email", {code: document.getElementById("otp").value});
    verification.reset();
    verification.hidden = !!result.verified;
    showMessage(result.verified ? "Email verified. You can check out now." : "Check your inbox for a new code.");
    if (result.verified) returnToStore();
  } catch (error) {
    showMessage(error.message, true);
  } finally {
    verification.inert = false;
  }
}
verification.onsubmit = event => {
  event.preventDefault();
  handleCode(false);
};
document.getElementById("resend").onclick = () => handleCode(true);
const recovery = document.getElementById("recovery");
const resetEmail = document.getElementById("reset-email");
const resetFields = document.getElementById("reset-fields");
const resetCode = document.getElementById("reset-code");
const newPassword = document.getElementById("new-password");
const resetSubmit = document.getElementById("reset-submit");

document.getElementById("forgot").onclick = () => {
  password.value = "";
  form.hidden = true;
  recovery.reset();
  recovery.hidden = false;
  resetEmail.value = accountEmail || email.value;
  resetEmail.readOnly = !!accountEmail;
  document.getElementById("reset-back").textContent = accountEmail ? "Back to account" : "Back to sign in";
  resetFields.hidden = true;
  resetCode.required = newPassword.required = false;
  resetSubmit.textContent = "Send reset code";
  heading.textContent = "Reset password";
  description.textContent = "Enter your account email to request a code.";
  showMessage("");
  resetEmail.focus();
};

function backToLogin() {
  email.value = resetEmail.value;
  recovery.reset();
  recovery.hidden = true;
  showForm(false);
  password.focus();
}

document.getElementById("reset-back").onclick = () => {
  if (!accountEmail) return backToLogin();
  recovery.reset();
  recovery.hidden = true;
  checkSession();
};
document.getElementById("reset-resend").onclick = () => recoverPassword(true);
recovery.onsubmit = event => {
  event.preventDefault();
  recoverPassword(resetFields.hidden);
};

async function recoverPassword(requestCode) {
  const body = { email: resetEmail.value.trim() };
  for (const button of recovery.querySelectorAll("button")) button.disabled = true;
  resetEmail.readOnly = true;
  showMessage("Please wait…");
  try {
    if (requestCode) {
      await post("forgot-password", body);
      resetFields.hidden = false;
      resetCode.required = newPassword.required = true;
      resetCode.value = "";
      resetSubmit.textContent = "Reset password";
      description.textContent = "Enter the code and choose a new password.";
      showMessage("If this account exists, check your inbox. Codes expire in 10 minutes. Wait one minute before resending.");
      resetCode.focus();
    } else {
      await post("reset-password", { ...body, code: resetCode.value, password: newPassword.value });
      backToLogin();
      showMessage("Password changed. Sign in with your new password.");
    }
  } catch (error) {
    resetEmail.readOnly = !!accountEmail || !resetFields.hidden;
    showMessage(error.message, true);
  } finally {
    for (const button of recovery.querySelectorAll("button")) button.disabled = false;
  }
}

document.getElementById("profile-form").onsubmit = async event => {
  event.preventDefault();
  profile.inert = true;
  try {
    const saved = await post("profile", {name: profileName.value, address: address.value});
    profileName.value = saved.name;
    address.value = saved.address;
    heading.textContent = "Welcome, " + saved.name;
    showMessage("Profile saved.");
  } catch (error) {
    showMessage(error.message, true);
  } finally {
    profile.inert = false;
  }
};

document.getElementById("profile-reset").onclick = () => {
  profile.hidden = logout.hidden = verification.hidden = true;
  document.getElementById("forgot").onclick();
  description.textContent = "Send a reset code to your account email.";
  resetSubmit.focus();
};

checkSession();
