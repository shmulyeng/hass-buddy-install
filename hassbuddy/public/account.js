const main = document.querySelector("main"),
  nav = document.querySelector("nav");
export const esc = (s) =>
  String(s)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll('"', "&quot;");
export async function post(path, body = {}) {
  const r = await fetch(path.startsWith("/") ? "." + path : path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (r.status === 429)
    throw Error("Too many sign-in attempts. Wait a minute and try again.");
  if (!r.ok) throw Error("Request failed");
  return r.json();
}
const loginFields = `<label>Username<input required name="name" maxlength="40" autocomplete="username"></label><label>Password<input type="password" required name="password" autocomplete="current-password"></label>`;
const familyFields = `<label>Username<input required name="name" maxlength="40" autocomplete="off" autocapitalize="none"></label><label>New password<input type="password" name="password" required minlength="12" maxlength="200" autocomplete="new-password"></label><label>Confirm password<input type="password" name="confirmation" required minlength="12" maxlength="200" autocomplete="new-password"></label>`;
const illustration = `<svg class="welcome" aria-hidden="true" viewBox="0 0 400 132" xmlns="http://www.w3.org/2000/svg">
<defs><linearGradient id="sky" x2="0" y2="1"><stop stop-color="#d9caff"/><stop offset="1" stop-color="#fff1cb"/></linearGradient><linearGradient id="glass" x2="0" y2="1"><stop stop-color="#fff8cb"/><stop offset="1" stop-color="#ffb654"/></linearGradient></defs>
<rect width="400" height="132" fill="url(#sky)"/>
<circle cx="287" cy="57" r="36" fill="#fff5c8"/>
<path fill="#b6abef" d="M0 58Q66 48 136 93T301 79Q347 53 400 66V132H0Z"/>
<path fill="#8770d8" d="M0 89Q80 68 154 95T315 87Q367 78 400 95V132H0Z"/>
<g fill="#46527b"><path d="M75 117Q42 99 76 42Q105 97 75 117M333 110Q313 102 333 51Q360 103 333 110"/></g>
<path fill="#fff2df" d="M121 123V71L178 26L231 71V124Z"/><path fill="#e4ac96" d="M230 123V70H304V123Z"/>
<path fill="#5732a8" d="M177 25H255L314 73H231Z"/><path fill="#382063" d="M106 73L177 16L246 73H229L177 31L123 73Z"/>
<path fill="#774bc2" d="M161 123V92A16 16 0 0 1 193 92V123Z"/><circle fill="#ffcf64" cx="185" cy="105" r="2"/>
<g fill="url(#glass)" stroke="#703959" stroke-width="3"><circle cx="177" cy="55" r="10"/><rect x="132" y="81" width="18" height="25" rx="3"/><rect x="204" y="81" width="18" height="25" rx="3"/><rect x="245" y="81" width="44" height="25" rx="3"/></g>
<path stroke="#703959" stroke-width="2" d="M267 81V106M246 92H288M132 92H150M204 92H222M177 45V65M167 55H187"/>
<path fill="#397775" d="M0 101Q29 85 52 109Q85 82 105 113Q131 102 147 126H258Q282 100 300 112Q319 92 349 110Q375 85 400 95V132H0Z"/>
<path fill="#252042" d="M0 120Q54 104 117 124L300 123Q350 110 400 117V132H0Z"/>
<path fill="#edc9a6" d="M159 122H195L205 132H149Z"/></svg>`;

export const invitationCode = () =>
  location.hash.startsWith("#/") ? "" : location.hash.slice(1);

export async function identify() {
  const { user, apkUrl, setup, remote, guestProfiles, familyProfiles } = await (
    await fetch("./session")
  ).json();
  const linkCode = invitationCode();
  if (linkCode) {
    sessionStorage.setItem("invite", linkCode);
    history.replaceState(null, "", location.pathname);
  }
  const code = linkCode || sessionStorage.getItem("invite");
  if (user && !code) {
    nav.hidden = false;
    user.apkUrl = apkUrl;
    user.guestProfiles = guestProfiles || [];
    user.familyProfiles = familyProfiles || [];
    if (user.hiddenTabs?.includes("account")) {
      const signout = document.createElement("button");
      signout.textContent = "Sign out";
      signout.onclick = async () => {
        await post("/logout");
        reloadAt("");
      };
      document.querySelector("header").append(signout);
    }
    if (user.impersonator) showImpersonation(user);
    return user;
  }
  document.querySelector("#status").textContent = "";
  main.innerHTML = `<div class="login">${illustration}<h1>${setup ? "Set up your home" : "Welcome home"}</h1><p>${setup ? "Create your administrator account. Choose a password with at least 12 characters." : "Sign in to access your rooms."}</p><form>${loginFields}${setup && remote ? '<input type="password" placeholder="Setup code" name="code" required>' : ""}<label><input name="remember" type="checkbox" checked> Remember this device</label><button class="active">${setup ? "Create account" : "Sign in"}</button></form><button id="guest">Continue as guest</button><div id="hint" role="alert"></div></div>`;
  const hint = main.querySelector("#hint");
  main.querySelector("form").onsubmit = async (e) => {
    e.preventDefault();
    const submit = e.target.querySelector("button");
    if (submit.disabled) return;
    submit.disabled = true;
    const f = new FormData(e.target);
    try {
      await post("/login", {
        ...Object.fromEntries(f),
        setup,
        remember: f.has("remember"),
      });
      sessionStorage.removeItem("invite");
      location.reload();
    } catch (error) {
      hint.textContent = error.message.startsWith("Too many sign-in attempts")
        ? error.message
        : "Check your username and password and try again.";
    } finally {
      submit.disabled = false;
    }
  };
  async function join(link) {
    const button = main.querySelector("#guest");
    if (button.disabled) return;
    button.disabled = true;
    try {
      await post("/join", { code: link });
      sessionStorage.removeItem("invite");
      location.reload();
    } catch {
      sessionStorage.removeItem("invite");
      hint.textContent = "This invitation is invalid or expired.";
      button.disabled = false;
    }
  }
  main.querySelector("#guest").onclick = () => {
    const link =
      sessionStorage.getItem("invite") ||
      hint.querySelector("input")?.value.trim().split("#").pop();
    if (!link) {
      hint.innerHTML =
        '<label>Paste your invitation link, then continue as guest.<input type="password" autocomplete="off" aria-label="Invitation link"></label>';
      hint.querySelector("input").focus();
      return;
    }
    return join(link);
  };
  if (code) await join(code);
  return null;
}
const until = (t) => new Date(t).toLocaleString();
const accountIcons = {
  person:
    '<circle cx="12" cy="8" r="3"/><path d="M5 20v-2a4 4 0 0 1 4-4h6a4 4 0 0 1 4 4v2z"/>',
  more: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
  eye: '<path d="M2 12s4-6 10-6 10 6 10 6-4 6-10 6S2 12 2 12Z"/><circle cx="12" cy="12" r="2.5"/>',
  shield:
    '<path d="m12 3 7 3v5c0 5-3 8-7 10-4-2-7-5-7-10V6l7-3Z"/><path d="m9 12 2 2 4-4"/>',
  key: '<circle cx="8" cy="14" r="4"/><path d="m11 11 7-7 3 3-2 2m-2-2-2 2"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
  trash: '<path d="M4 7h16m-10 0V4h4v3m4 0-1 13H7L6 7m4 4v5m4-5v5"/>',
  logout: '<path d="M10 4H5v16h5m0-8h11m-4-4 4 4-4 4"/>',
  download: '<path d="M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5"/>',
};
const icon = (key) =>
  `<svg viewBox="0 0 24 24" aria-hidden="true">${accountIcons[key]}</svg>`;
function accountDialog(title, fields, submitLabel, onSubmit) {
  const dialog = document.createElement("dialog");
  dialog.className = "arrange";
  dialog.setAttribute("aria-labelledby", "account-dialog-title");
  dialog.innerHTML = `<h2 id="account-dialog-title">${esc(title)}</h2><form class="manage-user">
    ${fields}<small role="alert"></small>
    <div class="tabs"><button type="button">Cancel</button><button class="active">${esc(submitLabel)}</button></div></form>`;
  const form = dialog.querySelector("form");
  const submit = form.querySelector("button.active");
  form.querySelector('[type="button"]').onclick = () => dialog.close();
  form.onsubmit = async (event) => {
    event.preventDefault();
    if (submit.disabled) return;
    submit.disabled = true;
    try {
      await onSubmit(Object.fromEntries(new FormData(form)), dialog);
    } catch {
      form.querySelector('[role="alert"]').textContent =
        "Could not save. Check the details and try again.";
      submit.disabled = false;
    }
  };
  dialog.addEventListener("close", () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
  return dialog;
}
function createProfileDialog(profiles) {
  const sources = profiles
    .map(
      (profile) =>
        `<option value="${esc(profile.id)}">${esc(profile.name)}</option>`,
    )
    .join("");
  accountDialog(
    "New Guest profile",
    `<label>Profile name<input name="name" required maxlength="60"></label>
    ${sources ? `<label>Start from<select name="copyFrom"><option value="">Blank profile</option>${sources}</select></label><small>Copying a profile includes its device permissions and layout. Invitations are created separately.</small>` : ""}`,
    "Create profile",
    async (fields, dialog) => {
      await post("/guest-profile", fields);
      dialog.close();
      reloadAt("#/account");
    },
  );
}
function invitationStatus(invite) {
  if (invite.expires !== null) {
    return invite.expires > Date.now() ? "Expires " + until(invite.expires) : "Expired";
  }
  if (!invite.firstUseDuration) return "Never expires";
  for (const [unit, milliseconds] of [
    ["week", 604800000],
    ["day", 86400000],
    ["minute", 60000],
  ]) {
    if (invite.firstUseDuration % milliseconds === 0) {
      const amount = invite.firstUseDuration / milliseconds;
      return `Expires ${amount} ${unit}${amount === 1 ? "" : "s"} after first use`;
    }
  }
  return "Expires after first use";
}
function createInvitationDialog(profile, shareOrigin, onCreate) {
  const dialog = accountDialog(
    `Add invitation · ${profile.name}`,
    `<label>Guest name<input name="name" required maxlength="60"></label>
    <label>Expires after<select name="days"><option value="1">24 hours</option><option value="7" selected>7 days</option><option value="30">30 days</option><option value="never">Never expires</option><option value="first">After first use</option></select></label>
    <div data-first-use hidden><label>Duration<input type="number" name="amount" min="1" step="1" required disabled></label><label>Unit<select name="unit" disabled><option value="minutes">Minutes</option><option value="days">Days</option><option value="weeks">Weeks</option></select></label></div>`,
    "Create invitation",
    async (fields, dialog) => {
      const { code } = await post("/invite", {
        name: fields.name,
        ...(fields.days === "first"
          ? { firstUse: { amount: Number(fields.amount), unit: fields.unit } }
          : { days: fields.days === "never" ? null : Number(fields.days) }),
        profile: profile.id,
      });
      if (!dialog.open) return onCreate();
      dialog.addEventListener("close", onCreate, { once: true });
      showInvitationLink(dialog, shareOrigin + "/#" + code, "Invitation ready");
    },
  );
  const form = dialog.querySelector("form");
  const duration = form.querySelector("[data-first-use]");
  form.elements.days.addEventListener("change", () => {
    duration.hidden = form.elements.days.value !== "first";
    form.elements.amount.disabled = duration.hidden;
    form.elements.unit.disabled = duration.hidden;
  });
}
function showInvitationLink(dialog, link, title) {
  dialog.setAttribute("aria-labelledby", "guest-dialog-title");
  dialog.innerHTML = `<h2 id="guest-dialog-title">${esc(title)}</h2><label>Invitation link<input readonly></label><p>Copy this private link to share it.</p><div class="tabs"><button id="close-invitation">Done</button><button id="copy-invitation" class="active">Copy link</button></div>`;
  const input = dialog.querySelector("input");
  input.value = link;
  dialog.querySelector("#close-invitation").onclick = () => dialog.close();
  dialog.querySelector("#copy-invitation").onclick = async (event) => {
    input.select();
    try {
      await navigator.clipboard.writeText(input.value);
      event.target.textContent = "Copied";
    } catch {
      input.focus();
    }
  };
  input.focus();
  input.select();
}
function reloadAt(hash) {
  history.replaceState(null, "", location.pathname + hash);
  location.reload();
}
function userAction({ title, message, action, name, reset = false }, done) {
  const dialog = document.createElement("dialog");
  dialog.className = "arrange";
  dialog.setAttribute("aria-labelledby", "manage-user-title");
  dialog.innerHTML = `<h2 id="manage-user-title">${esc(title)}</h2>
    <p>${esc(message)}</p><form class="manage-user">
      <label>Your administrator password<input name="adminPassword" type="password" autocomplete="current-password" required maxlength="200"></label>
      ${reset ? '<label>New password<input name="password" type="password" autocomplete="new-password" required minlength="12" maxlength="200"></label><label>Confirm new password<input name="confirmation" type="password" autocomplete="new-password" required maxlength="200"></label>' : ""}
      <small role="alert"></small><div class="tabs"><button type="button">Cancel</button><button type="submit" class="active">${esc(title)}</button></div>
    </form>`;
  const form = dialog.querySelector("form");
  const feedback = dialog.querySelector("[role=alert]");
  const submit = dialog.querySelector("[type=submit]");
  dialog.querySelector("[type=button]").onclick = () => dialog.close();
  form.onsubmit = async (event) => {
    event.preventDefault();
    if (submit.disabled) return;
    const { adminPassword, password, confirmation } = Object.fromEntries(
      new FormData(form),
    );
    if (reset && password !== confirmation) {
      feedback.textContent = "The new passwords must match.";
      return;
    }
    submit.disabled = true;
    try {
      const result = await post(action, { name, adminPassword, password });
      dialog.close();
      done(result);
    } catch {
      feedback.textContent =
        "Could not complete the request. Check your administrator password and try again.";
      submit.disabled = false;
    }
  };
  dialog.onclose = () => dialog.remove();
  document.body.append(dialog);
  dialog.showModal();
}
function showImpersonation(user) {
  const banner = document.createElement("aside");
  banner.className = "impersonation-banner";
  banner.innerHTML = `<div>Viewing as <b>${esc(user.name)}</b><small>Ends by ${esc(new Date(user.expires).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }))}</small></div><button>Return to admin</button>`;
  banner.querySelector("button").onclick = () =>
    userAction(
      {
        title: "Return to admin",
        message: `Confirm your password for ${user.impersonator}.`,
        action: "/end-impersonation",
      },
      () => reloadAt("#/account"),
    );
  main.before(banner);
  window.setTimeout(() => reloadAt(""), Math.max(0, user.expires - Date.now()));
}
export async function account(user) {
  main.innerHTML = `<h1>Account</h1><div class="line signed-in-account"><span class="account-avatar">${icon("person")}</span><div><strong>${esc(user.name)}</strong><small>${user.role === "admin" ? "Administrator" : user.role === "family" ? "Family" : "Guest"}</small></div><button id="logout" class="account-icon" aria-label="Sign out" title="Sign out">${icon("logout")}</button></div>
    <a class="line apk-download" href="${esc(user.apkUrl)}" download><span class="account-avatar">${icon("download")}</span>Download Android APK</a>
    <section id="panel"></section>`;
  main.querySelector("#logout").onclick = async () => {
    await post("/logout");
    history.replaceState(null, "", location.pathname);
    location.reload();
  };
  if (user.role !== "admin") return;
  const panel = main.querySelector("#panel");
  const a = await (await fetch("./admin")).json();
  if (!panel.isConnected) return;
  const labels = { clean: "Clean", plans: "Schedules", account: "Account" };
  const tabFields = (hidden = []) =>
    Object.entries(labels)
      .map(([tab, label]) =>
        `<label><input type="checkbox" name="tab" value="${tab}" ${hidden.includes(tab) ? "" : "checked"}> ${label}</label>`,
      )
      .join("");
  function hiddenTabs(fields) {
    const visible = fields.getAll("tab");
    return Object.keys(labels).filter((tab) => !visible.includes(tab));
  }
  panel.innerHTML = `<section class="account-section"><h2>Users</h2><div id="users">
 ${a.users
   .map(
     (
       u,
       index,
     ) => `<div class="line user-row"><span class="account-avatar">${icon("person")}</span><div class="user-name">${esc(u.name)}<small>${u.role === "admin" ? "Administrator" : "Family"}</small></div>
 <details class="user-menu"><summary class="account-icon" aria-label="Actions for ${esc(u.name)}" title="Actions for ${esc(u.name)}">${icon("more")}</summary><div class="user-menu-list">
 ${u.role === "family" ? `<button data-impersonate="${index}">${icon("eye")}View as</button><button data-family-tabs="${index}">${icon("eye")}Visible tabs</button><button data-promote="${index}">${icon("shield")}Make admin</button>` : ""}
 <button data-reset-user="${index}">${icon("key")}Reset password</button>
 ${u.role === "family" ? `<button data-delete-family="${index}">${icon("trash")}Delete account</button>` : ""}</div></details></div>`,
   )
   .join("")}</div>
 <div id="user-feedback" role="status"></div>
 <details><summary>Add family member</summary><form id="family">${familyFields}<small>Use at least 12 characters.</small><small id="family-error" role="alert"></small><button class="active">Create family account</button></form></details>
 </section>
 <section class="account-section"><div class="guest-invitation-heading"><h2>Guest profiles</h2><button id="new-guest-profile" class="account-icon" aria-label="Add Guest profile" title="Add Guest profile" aria-haspopup="dialog">${icon("plus")}</button></div>
 ${a.guestProfiles
   .map(
     (
       profile,
     ) => `<details class="guest-account" data-guest-account="${esc(profile.id)}"><summary>${esc(profile.name)}</summary>
   <div class="guest-invitation-heading"><h3>Invitations</h3>
     ${a.shareOrigin ? `<button class="account-icon" data-new-invite="${esc(profile.id)}" aria-label="Add invitation for ${esc(profile.name)}" title="Add invitation" aria-haspopup="dialog">${icon("plus")}</button>` : ""}
   </div>

   ${
     a.invites
       .filter((invite) => invite.profile === profile.id)
       .map(
         (invite) =>
           `<div class="line guest-invite"><div>${esc(invite.name)}<small>${esc(invitationStatus(invite))}</small></div><div class="invite-actions">${a.shareOrigin && (invite.expires === null || invite.expires > Date.now()) ? `<button class="account-icon" data-copy-invite="${invite.id}" aria-label="Copy invitation link for ${esc(invite.name)}" title="Copy link">${icon("copy")}</button>` : ""}<button class="account-icon icon-danger" data-revoke="${invite.id}" aria-label="Revoke invitation for ${esc(invite.name)}" title="Revoke invitation">${icon("trash")}</button></div></div>`,
       )
       .join("") || "<p>No invitations for this profile.</p>"
   }
   <small class="invite-status" role="status"></small>
   <h3>Visible tabs</h3>
   <form class="profile-tabs" data-profile="${esc(profile.id)}">
     ${tabFields(profile.hiddenTabs)}
     <button class="active">Save tabs</button>
   </form><button class="account-icon icon-danger delete-profile" data-delete-profile="${esc(profile.id)}" aria-label="Delete profile" title="Delete profile">${icon("trash")}</button></details>`,
   )
   .join("")}
 </section><section class="account-section"><h2>Administration</h2>
 <details><summary>Remembered sessions</summary>${a.sessions
   .filter((s) => s.expires > Date.now())
   .map(
     (s) =>
       `<div class="line"><div>${esc(s.name)}<small>Expires ${until(s.expires)}</small></div>${user.id === s.id ? "This device" : `<button data-forget="${s.id}">Forget</button>`}</div>`,
   )
   .join("")}</details>
 <details><summary>Installation & diagnostics</summary><p>Home Assistant ${esc(a.version)} · ${esc(a.zone)}</p><p>YidCal · ${a.yidcal} entities</p><p>Cutie · ${esc(a.robot)}</p><p>${location.protocol === "http:" ? "Local preview. Invitation links only work on this computer." : "HTTPS enabled"}</p></details>
 <details id="activity-history"><summary>Activity history</summary>
   <div class="tabs profiles" role="group" aria-label="History category"><button data-history="activity">User activity</button><button data-history="admin">Admin changes</button></div>
   <div id="history-entries"></div>
 </details></section>`;
  function showHistory(category) {
    panel.querySelectorAll("[data-history]").forEach((button) => {
      const active = button.dataset.history === category;
      button.classList.toggle("active", active);
      button.setAttribute("aria-pressed", String(active));
    });
    panel.querySelector("#history-entries").innerHTML =
      a.history
        .filter((entry) => entry.category === category)
        .map(
          (entry) =>
            `<p>${esc(entry.message)}<small>${esc(entry.actor)} · ${until(entry.time)}</small></p>`,
        )
        .join("") || "<p>No events in this category.</p>";
  }
  showHistory("activity");
  panel.onsubmit = async (e) => {
    e.preventDefault();
    const form = e.target;
    const fields = new FormData(form);
    const f = Object.fromEntries(fields);
    if (e.target.id === "family" && f.password !== f.confirmation) {
      panel.querySelector("#family-error").textContent =
        "The passwords must match.";
      return;
    }
    try {
      if (e.target.dataset.profile) {
        await post("/guest-tabs", {
          profile: e.target.dataset.profile,
          hidden: hiddenTabs(fields),
        });
        reloadAt("#/account");
        return;
      }
      const result = await post("/" + form.id, f);
      await account(user);
      if (result.username) {
        main.querySelector("#user-feedback").textContent =
          `Family account created for ${result.username}.`;
      }
    } catch {
      alert(
        e.target.id === "family"
          ? "Could not save. Check the name and password."
          : "Could not save Guest settings. Check the details and try again.",
      );
    }
  };
  panel.onkeydown = (event) => {
    if (event.key !== "Escape") return;
    const menu = event.target.closest(".user-menu[open]");
    if (menu) {
      menu.open = false;
      menu.querySelector("summary").focus();
    }
  };
  panel.onfocusout = (event) => {
    const menu = event.target.closest(".user-menu[open]");
    if (menu && event.relatedTarget && !menu.contains(event.relatedTarget))
      menu.open = false;
  };
  panel.onclick = async (e) => {
    const menu = e.target.closest(".user-menu");
    panel.querySelectorAll(".user-menu[open]").forEach((item) => {
      if (item !== menu) item.open = false;
    });
    const button = e.target.closest("button");
    if (!button) return;
    if (menu) {
      menu.open = false;
      menu.querySelector("summary").focus();
    }
    const d = button.dataset;
    if (d.history) return showHistory(d.history);
    if (button.id === "new-guest-profile")
      return createProfileDialog(a.guestProfiles);
    if (d.newInvite) {
      const profile = a.guestProfiles.find((item) => item.id === d.newInvite);
      return createInvitationDialog(profile, a.shareOrigin, async () => {
        if (!panel.isConnected) return;
        await account(user);
        const section = main.querySelector(
          `[data-guest-account="${profile.id}"]`,
        );
        if (section) section.open = true;
      });
    }
    if (d.copyInvite) {
      button.disabled = true;
      try {
        const { code } = await post("/copy-invite", {
          id: Number(d.copyInvite),
        });
        const link = a.shareOrigin + "/#" + code;
        try {
          await navigator.clipboard.writeText(link);
          button.title = "Link copied";
          const status = button
            .closest(".guest-account")
            .querySelector(".invite-status");
          status.textContent = "Invitation link copied.";
        } catch {
          const dialog = document.createElement("dialog");
          dialog.className = "arrange";
          document.body.append(dialog);
          dialog.addEventListener("close", () => dialog.remove());
          showInvitationLink(dialog, link, "Invitation link");
          dialog.showModal();
          dialog.querySelector("input").select();
        }
      } catch {
        alert("Could not copy this invitation. It may have expired.");
      } finally {
        button.disabled = false;
      }
      return;
    }
    if (d.deleteProfile) {
      const profile = a.guestProfiles.find(
        (item) => item.id === d.deleteProfile,
      );
      if (
        confirm(
          `Delete ${profile.name}? This revokes its invitations and signs its guests out.`,
        )
      ) {
        try {
          await post("/delete-guest-profile", {
            profile: profile.id,
            confirmed: true,
          });
          reloadAt("#/account");
        } catch {
          alert("Could not delete this Guest profile.");
        }
      }
      return;
    }
    if (d.familyTabs !== undefined) {
      const target = a.users[Number(d.familyTabs)];
      return accountDialog(
        `Visible tabs for ${target.name}`,
        `<div class="profile-tabs">${tabFields(target.hiddenTabs)}</div>`,
        "Save tabs",
        async (_, dialog) => {
          const hidden = hiddenTabs(new FormData(dialog.querySelector("form")));
          await post("/family-tabs", { name: target.name, hidden });
          target.hiddenTabs = hidden;
          dialog.close();
          panel.querySelector("#user-feedback").textContent = `Tabs saved for ${target.name}.`;
        },
      );
    }
    if (d.deleteFamily !== undefined) {
      const target = a.users[Number(d.deleteFamily)];
      return userAction(
        {
          title: "Delete account",
          message: `Permanently delete ${target.name}’s Family account and sign them out on all devices?`,
          action: "/delete-family",
          name: target.name,
        },
        async () => {
          if (!panel.isConnected) return;
          await account(user);
          const feedback = main.querySelector("#user-feedback");
          if (feedback)
            feedback.textContent = `Deleted Family account for ${target.name}.`;
        },
      );
    }
    if (d.promote !== undefined) {
      const target = a.users[Number(d.promote)];
      return userAction(
        {
          title: "Make administrator",
          message: `${target.name} will be able to manage users, invitations, profiles, and device settings. They’ll need to sign in again.`,
          action: "/promote-family",
          name: target.name,
        },
        async () => {
          if (!panel.isConnected) return;
          await account(user);
          const feedback = main.querySelector("#user-feedback");
          if (feedback)
            feedback.textContent = `${target.name} is now an administrator.`;
        },
      );
    }
    const index = d.impersonate ?? d.resetUser;
    if (index !== undefined) {
      const target = a.users[Number(index)];
      const reset = d.resetUser !== undefined;
      return userAction(
        {
          title: reset ? "Reset password" : "View as user",
          message: reset
            ? `Set a new password for ${target.name}. This signs them out on all devices.`
            : `Use ${target.name}’s Family permissions for up to 15 minutes. Changes take effect and are recorded in Activity history.`,
          action: reset ? "/reset-password" : "/impersonate",
          name: target.name,
          reset,
        },
        async (result) => {
          if (!reset || result.signedOut)
            return reloadAt(reset ? "" : "#/home");
          if (!panel.isConnected) return;
          await account(user);
          const feedback = main.querySelector("#user-feedback");
          if (feedback)
            feedback.textContent = `Password reset for ${target.name}.`;
        },
      );
    }
    if ((d.revoke || d.forget) && confirm("End this access now?")) {
      try {
        await post(d.revoke ? "/revoke" : "/forget", {
          id: Number(d.revoke || d.forget),
        });
        await account(user);
      } catch {
        alert("Could not end this access.");
      }
    }
  };
}
