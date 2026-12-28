import {
  db,
  guestProfile,
  guestProfiles,
  createGuestProfile,
  guestHiddenTabs,
  saveGuestTabs,
  optionalTabs,
  familyScreen,
  deleteFamilyLayout,
} from "./screens.mjs";
import {
  randomBytes,
  createHash,
  createHmac,
  scryptSync,
  timingSafeEqual,
} from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
db.exec(`
CREATE TABLE IF NOT EXISTS users(name TEXT PRIMARY KEY,role TEXT,salt TEXT,password BLOB);
CREATE TABLE IF NOT EXISTS invitations(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, hash TEXT, expires INTEGER);
CREATE TABLE IF NOT EXISTS sessions(id INTEGER PRIMARY KEY AUTOINCREMENT, hash TEXT, name TEXT, role TEXT, expires INTEGER, invite INTEGER);
CREATE TABLE IF NOT EXISTS history(id INTEGER PRIMARY KEY AUTOINCREMENT, time INTEGER, actor TEXT, message TEXT);
CREATE TABLE IF NOT EXISTS impersonations(session_id INTEGER PRIMARY KEY, target TEXT NOT NULL, expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS family_tab_settings(name TEXT PRIMARY KEY REFERENCES users(name) ON DELETE CASCADE, hidden TEXT NOT NULL);
`);
if (
  !db
    .prepare("PRAGMA table_info(sessions)")
    .all()
    .some((column) => column.name === "remember")
) {
  db.exec(
    "ALTER TABLE sessions ADD COLUMN remember INTEGER NOT NULL DEFAULT 0",
  );
}
const run = (q, ...args) => db.prepare(q).run(...args);
if (
  !db
    .prepare("PRAGMA table_info(history)")
    .all()
    .some((column) => column.name === "category")
) {
  db.exec(`ALTER TABLE history ADD COLUMN category TEXT NOT NULL DEFAULT 'activity';
    UPDATE history SET category='admin' WHERE
      message LIKE 'Created %account%' OR message LIKE 'Created Guest profile %'
      OR message LIKE 'Created invitation%' OR message LIKE 'Updated tabs%'
      OR message LIKE 'Reset password%' OR message LIKE 'Started impersonating%'
      OR message='Ended impersonation' OR message LIKE 'Copied Family%'
      OR message LIKE 'Reordered %' OR message LIKE 'Edited % devices'
      OR message LIKE 'Hid % on %' OR message LIKE 'Showed % on %'
      OR message LIKE 'revoke %' OR message LIKE 'forget %' OR message LIKE 'family %'`);
}
if (
  !db
    .prepare("PRAGMA table_info(invitations)")
    .all()
    .some((column) => column.name === "profile")
) {
  db.exec(
    "ALTER TABLE invitations ADD COLUMN profile TEXT NOT NULL DEFAULT 'guest'",
  );
}
const one = (q, ...args) => db.prepare(q).get(...args);
if (
  !db
    .prepare("PRAGMA table_info(invitations)")
    .all()
    .some((column) => column.name === "share_hash")
) {
  db.exec("ALTER TABLE invitations ADD COLUMN share_hash TEXT");
}
db.exec(
  "CREATE INDEX IF NOT EXISTS invitations_share_hash ON invitations(share_hash)",
);
if (!db.prepare("PRAGMA table_info(invitations)").all().some(
  (column) => column.name === "first_use_duration",
)) {
  db.exec("ALTER TABLE invitations ADD COLUMN first_use_duration INTEGER");
}
const all = (q) => db.prepare(q).all();
const familyHiddenTabs = (name) =>
  JSON.parse(one("SELECT hidden FROM family_tab_settings WHERE name=?", name)?.hidden ?? "[]");
export const familyProfiles = () =>
  all("SELECT name FROM users WHERE role='family' ORDER BY name COLLATE NOCASE")
    .map(({name}) => ({id:familyScreen(name),name,hiddenTabs:familyHiddenTabs(name)}));
const hash = (s) => createHash("sha256").update(String(s)).digest("hex");
const token = () => randomBytes(32).toString("hex");
const day = 86400000;
const invitationUnits = new Map([
  ["minutes", 60000],
  ["days", day],
  ["weeks", 7 * day],
]);
const failures = [];
let inviteLinkKey;
function shareInvitation(id) {
  const invite = one(
    "SELECT hash FROM invitations WHERE id=? AND (expires IS NULL OR expires>?)",
    id,
    Date.now(),
  );
  if (!invite) throw Error("Invitation expired");
  if (!inviteLinkKey) {
    if (process.env.HB_TEST === "1") inviteLinkKey = randomBytes(32);
    else {
      const path = ".private/invite-link-key";
      try {
        inviteLinkKey = readFileSync(path);
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
        const key = randomBytes(32);
        try {
          writeFileSync(path, key, { flag: "wx", mode: 0o600 });
        } catch (writeError) {
          if (writeError.code !== "EEXIST") throw writeError;
        }
        inviteLinkKey = readFileSync(path);
      }
    }
  }
  const code = createHmac("sha256", inviteLinkKey)
    .update("hassbuddy-invitation:" + id + ":" + invite.hash)
    .digest("hex");
  run("UPDATE invitations SET share_hash=? WHERE id=?", hash(code), id);
  return { code };
}
export const setupNeeded = () => !one("SELECT 1 FROM users");
export function session(req) {
  const key = req.headers.cookie?.match(/(?:^|; )hb=([a-f0-9]{64})/)?.[1];
  if (!key) return null;
  const owner = one(
    "SELECT id,name,role,expires,invite FROM sessions WHERE hash=? AND expires>?",
    hash(key),
    Date.now(),
  );
  if (!owner) return null;
  if (owner.role === "guest") {
    const link = one(
      "SELECT profile FROM invitations WHERE id=? AND (expires IS NULL OR expires>?)",
      owner.invite,
      Date.now(),
    );
    if (!link || !guestProfile(link.profile)) return null;
    const { invite, ...guest } = owner;
    return {
      ...guest,
      profile: link.profile,
      hiddenTabs: guestHiddenTabs(link.profile),
    };
  }
  delete owner.invite;
  if (owner.role === "family")
    return { ...owner, hiddenTabs: familyHiddenTabs(owner.name) };
  const view = one(
    "SELECT target,expires FROM impersonations WHERE session_id=?",
    owner.id,
  );
  if (!view) return owner;
  if (view.expires <= Date.now() || owner.role !== "admin") {
    endSession(owner.id);
    return null;
  }
  const target = one(
    "SELECT name,role FROM users WHERE name=? AND role='family'",
    view.target,
  );
  if (!target) {
    endSession(owner.id);
    return null;
  }
  return {
    ...owner,
    ...target,
    hiddenTabs: familyHiddenTabs(target.name),
    impersonator: owner.name,
    expires: Math.min(view.expires, owner.expires),
  };
}
export function log(actor, message, category = "activity") {
  if (typeof actor === "object") {
    actor = actor.impersonator
      ? `${actor.impersonator} as ${actor.name}`
      : actor.name;
  }
  run(
    "INSERT INTO history(time,actor,message,category) VALUES(?,?,?,?)",
    Date.now(),
    actor,
    message,
    category,
  );
  run(
    "DELETE FROM history WHERE category=? AND id < (SELECT id FROM history WHERE category=? ORDER BY id DESC LIMIT 1 OFFSET 999)",
    category,
    category,
  );
}
function endSession(id) {
  run("DELETE FROM impersonations WHERE session_id=?", id);
  run("DELETE FROM sessions WHERE id=?", id);
}
function verifyAdmin(name, password) {
  if (typeof password !== "string" || password.length > 200) throw Error();
  while (failures.length && failures[0] < Date.now() - 60000) failures.shift();
  if (failures.length >= 10) throw Error();
  failures.push(Date.now());
  const admin = one(
    "SELECT password,salt FROM users WHERE name=? AND role='admin'",
    name,
  );
  if (
    !admin ||
    !timingSafeEqual(admin.password, scryptSync(password, admin.salt, 64))
  )
    throw Error();
  failures.pop();
}
function cookie(res, key, lifetime = "") {
  res.setHeader(
    "Set-Cookie",
    "hb=" +
      key +
      "; HttpOnly; SameSite=Lax" +
      (process.env.PUBLIC_ORIGIN ? "; Secure" : "") +
      lifetime,
  );
}
function changeView(user, target, res) {
  const key = token();
  db.exec("BEGIN");
  try {
    if (target) {
      run(
        "INSERT INTO impersonations VALUES(?,?,?)",
        user.id,
        target,
        Date.now() + 15 * 60000,
      );
    } else {
      run("DELETE FROM impersonations WHERE session_id=?", user.id);
    }
    run("UPDATE sessions SET hash=? WHERE id=?", hash(key), user.id);
    log(
      user,
      target ? "Started impersonating " + target : "Ended impersonation",
      "admin",
    );
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  const saved = one(
    "SELECT expires,remember FROM sessions WHERE id=?",
    user.id,
  );
  cookie(
    res,
    key,
    !target && saved.remember
      ? "; Max-Age=" +
          Math.max(0, Math.floor((saved.expires - Date.now()) / 1000))
      : "",
  );
  return {};
}
function usernameKey(name) {
  return name.trim().normalize("NFC").toLowerCase().normalize("NFC");
}
function findLoginUser(name) {
  if (typeof name !== "string" || name.length > 100) return;
  const exact = one("SELECT * FROM users WHERE name=?", name);
  if (exact) return exact;
  const key = usernameKey(name);
  const matching = all("SELECT name FROM users").filter(
    (user) => usernameKey(user.name) === key,
  );
  if (matching.length === 1)
    return one("SELECT * FROM users WHERE name=?", matching[0].name);
}
function addUser(name, password, role) {
  if (typeof name !== "string") throw Error();
  name = name.trim().normalize("NFC");
  if (
    !/^[\p{L}\p{N} ._-]{1,40}$/u.test(name) ||
    !name.trim() ||
    typeof password !== "string" ||
    password.length < 12 ||
    password.length > 200
  )
    throw Error();
  if (
    all("SELECT name FROM users").some(
      (user) => usernameKey(user.name) === usernameKey(name),
    )
  ) {
    throw Error("Username already in use");
  }
  const salt = token();
  run(
    "INSERT INTO users VALUES(?,?,?,?)",
    name,
    role,
    salt,
    scryptSync(password, salt, 64),
  );
  return name;
}
export function access(user, path, body, res) {
  const { name, password, id } = body;
  let role,
    who = name,
    invite = null,
    expires = Date.now() + day * 90;
  if (path === "/logout") {
    if (user) endSession(user.id);
    cookie(res, "", "; Max-Age=0");
    return {};
  }
  if (path === "/end-impersonation") {
    if (!user?.impersonator) throw Error();
    verifyAdmin(user.impersonator, body.adminPassword);
    return changeView(user, null, res);
  }
  if (path === "/join") {
    const digest = hash(body.code);
    const link = one(
      "SELECT * FROM invitations WHERE (hash=? OR share_hash=?) AND (expires IS NULL OR expires>?)",
      digest,
      digest,
      Date.now(),
    );
    if (!link) throw Error();
    who = link.name;
    if (link.expires === null && link.first_use_duration !== null) {
      run(
        "UPDATE invitations SET expires=? WHERE id=? AND expires IS NULL",
        Date.now() + link.first_use_duration,
        link.id,
      );
      link.expires = one("SELECT expires FROM invitations WHERE id=?", link.id).expires;
    }
    expires = link.expires ?? expires;
    role = "guest";
    invite = link.id;
  } else if (path === "/login") {
    while (failures.length && failures[0] < Date.now() - 60000)
      failures.shift();
    if (failures.length >= 10) {
      res.statusCode = 429;
      return {
        error: "Too many sign-in attempts. Wait a minute and try again.",
      };
    }
    failures.push(Date.now());
    if (setupNeeded() && body.setup === true) {
      if (
        process.env.PUBLIC_ORIGIN &&
        (!process.env.SETUP_CODE || body.code !== process.env.SETUP_CODE)
      )
        throw Error();
      who = addUser(name, password, "admin");
    }
    const u = findLoginUser(who);
    if (
      !u ||
      typeof password !== "string" ||
      password.length > 200 ||
      !timingSafeEqual(u.password, scryptSync(password, u.salt, 64))
    )
      throw Error();
    failures.pop();
    role = u.role;
    who = u.name;
  } else {
    if (user?.role !== "admin") throw Error();
    if (path === "/copy-invite") {
      if (!Number.isInteger(id)) throw Error();
      return shareInvitation(id);
    }
    if (path === "/guest-profile") {
      if (body.copyFrom !== undefined && typeof body.copyFrom !== "string")
        throw Error();
      const profile = createGuestProfile(name, body.copyFrom);
      const source = guestProfile(body.copyFrom);
      log(
        user,
        "Created Guest profile " +
          profile.name +
          (source ? " from " + source.name : ""),
        "admin",
      );
      return { profile };
    }
    if (path === "/guest-tabs") {
      saveGuestTabs(body.profile, body.hidden);
      log(user, "Updated tabs for " + guestProfile(body.profile).name, "admin");
      return {};
    }
    if (path === "/family-tabs") {
      if (typeof name !== "string" ||
          !one("SELECT 1 FROM users WHERE name=? AND role='family'", name) ||
          !Array.isArray(body.hidden) ||
          !body.hidden.every((tab) => optionalTabs.includes(tab)))
        throw Error();
      run(
        "INSERT INTO family_tab_settings(name,hidden) VALUES(?,?) ON CONFLICT(name) DO UPDATE SET hidden=excluded.hidden",
        name,
        JSON.stringify(optionalTabs.filter((tab) => body.hidden.includes(tab))),
      );
      log(user, "Updated tabs for " + name, "admin");
      return {};
    }
    if (path === "/delete-guest-profile") {
      const profile = guestProfile(body.profile);
      if (!profile || body.confirmed !== true) throw Error();
      db.exec("BEGIN");
      try {
        run(
          "DELETE FROM sessions WHERE invite IN (SELECT id FROM invitations WHERE profile=?)",
          profile.id,
        );
        run("DELETE FROM invitations WHERE profile=?", profile.id);
        run("DELETE FROM preferences WHERE screen=?", profile.id);
        run("DELETE FROM layout_order WHERE screen=?", profile.id);
        run("DELETE FROM floor_controls WHERE screen=?", profile.id);
        run("DELETE FROM layout_names WHERE screen=?", profile.id);
        run("DELETE FROM room_vacuum WHERE screen=?", profile.id);
        run("DELETE FROM layout_hidden WHERE screen=?", profile.id);
        run("DELETE FROM guest_hidden_tabs WHERE profile=?", profile.id);
        run("DELETE FROM guest_profiles WHERE id=?", profile.id);
        log(
          user,
          "Deleted Guest profile " +
            profile.name +
            " and revoked its invitations",
          "admin",
        );
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
      return {};
    }
    if (path === "/promote-family") {
      if (typeof name !== "string") throw Error();
      verifyAdmin(user.name, body.adminPassword);
      db.exec("BEGIN");
      try {
        if (
          !run(
            "UPDATE users SET role='admin' WHERE name=? AND role='family'",
            name,
          ).changes
        )
          throw Error();
        run("DELETE FROM sessions WHERE name=? AND role='family'", name);
        run("DELETE FROM family_tab_settings WHERE name=?", name);
        deleteFamilyLayout(name);
        log(user, "Promoted " + name + " to administrator", "admin");
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
      return {};
    }
    if (path === "/delete-family") {
      if (typeof name !== "string") throw Error();
      verifyAdmin(user.name, body.adminPassword);
      db.exec("BEGIN");
      try {
        if (!run("DELETE FROM users WHERE name=? AND role='family'", name).changes)
          throw Error();
        run(
          "DELETE FROM sessions WHERE (name=? AND role='family') OR id IN (SELECT session_id FROM impersonations WHERE target=?)",
          name,
          name,
        );
        run("DELETE FROM impersonations WHERE target=?", name);
        deleteFamilyLayout(name);
        log(user, "Deleted Family account " + name, "admin");
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
      return {};
    }
    if (path === "/impersonate" || path === "/reset-password") {
      if (typeof name !== "string") throw Error();
      const target = one("SELECT name,role FROM users WHERE name=?", name);
      if (!target) throw Error();
      verifyAdmin(user.name, body.adminPassword);
      if (path === "/impersonate") {
        if (target.role !== "family") throw Error();
        return changeView(user, target.name, res);
      }
      if (
        typeof password !== "string" ||
        password.length < 12 ||
        password.length > 200
      )
        throw Error();
      const salt = token();
      const digest = scryptSync(password, salt, 64);
      db.exec("BEGIN");
      try {
        run(
          "UPDATE users SET salt=?,password=? WHERE name=?",
          salt,
          digest,
          target.name,
        );
        run(
          "DELETE FROM impersonations WHERE session_id IN (SELECT id FROM sessions WHERE name=? AND role=?)",
          target.name,
          target.role,
        );
        run(
          "DELETE FROM sessions WHERE name=? AND role=?",
          target.name,
          target.role,
        );
        log(user, "Reset password for " + target.name, "admin");
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
      const signedOut = user.name === target.name;
      if (signedOut) cookie(res, "", "; Max-Age=0");
      return { signedOut };
    }
    if (path === "/invite") {
      const code = token();
      const profile = guestProfile(body.profile ?? "guest");
      const now = Date.now();
      const startOnUse = body.firstUse !== undefined;
      let firstUseDuration = null;
      if (startOnUse) {
        const amount = body.firstUse?.amount;
        firstUseDuration = amount * invitationUnits.get(body.firstUse?.unit);
        if (
          !Number.isSafeInteger(amount) || amount < 1 ||
          !Number.isSafeInteger(firstUseDuration) ||
          now + firstUseDuration > 8.64e15
        ) throw Error();
      }
      if (
        !profile ||
        (!startOnUse && ![1, 7, 30, null].includes(body.days)) ||
        typeof name !== "string" ||
        !name.trim() ||
        name.length > 60
      )
        throw Error();
      const inviteRecord = run(
        "INSERT INTO invitations(name,hash,expires,profile,first_use_duration) VALUES(?,?,?,?,?)",
        name,
        hash(code),
        startOnUse || body.days === null ? null : now + day * body.days,
        profile.id,
        firstUseDuration,
      );
      log(
        user,
        "Created invitation for " + name + " · " + profile.name,
        "admin",
      );
      return shareInvitation(inviteRecord.lastInsertRowid);
    }
    if (path === "/family") {
      const username = addUser(name, password, "family");
      log(user, "Created family account " + username, "admin");
      return { username };
    }
    if (path === "/revoke") {
      const invitation = one(
        "SELECT name,profile FROM invitations WHERE id=?",
        id,
      );
      if (!invitation) throw Error();
      run("DELETE FROM invitations WHERE id=?", id);
      run("DELETE FROM sessions WHERE invite=?", id);
      log(
        user,
        "Revoked invitation for " +
          invitation.name +
          " · " +
          (guestProfile(invitation.profile)?.name || "Guest"),
        "admin",
      );
      return {};
    } else if (path === "/forget") endSession(id);
    else throw Error();
    log(user, path.slice(1) + " " + (name || id), "admin");
    return {};
  }
  const key = token();
  run("DELETE FROM sessions WHERE expires<=?", Date.now());
  run(
    "DELETE FROM impersonations WHERE session_id NOT IN (SELECT id FROM sessions)",
  );
  run(
    "INSERT INTO sessions(hash,name,role,expires,invite,remember) VALUES(?,?,?,?,?,?)",
    hash(key),
    who,
    role,
    expires,
    invite,
    Number(body.remember !== false),
  );
  cookie(
    res,
    key,
    body.remember === false
      ? ""
      : "; Max-Age=" + Math.floor((expires - Date.now()) / 1000),
  );
  log(who, "Signed in as " + role);
  return { role };
}
export function report() {
  return {
    users: all("SELECT name,role FROM users ORDER BY role,name COLLATE NOCASE")
      .map((user) => user.role === "family"
        ? { ...user, hiddenTabs: familyHiddenTabs(user.name) }
        : user),
    history: all(
      "SELECT * FROM history WHERE id IN (SELECT id FROM history WHERE category='activity' ORDER BY id DESC LIMIT 100) OR id IN (SELECT id FROM history WHERE category='admin' ORDER BY id DESC LIMIT 100) ORDER BY id DESC",
    ),
    invites: all(
      "SELECT id,name,expires,profile,first_use_duration AS firstUseDuration FROM invitations ORDER BY id DESC",
    ),
    guestProfiles: guestProfiles(),
    sessions: all("SELECT id,name,role,expires FROM sessions ORDER BY id DESC"),
  };
}
