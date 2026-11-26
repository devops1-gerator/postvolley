// Optional "Sign in with Google / GitHub / your own SSO" next to the built-in password login, using Passport.js.
// Passport only answers "who is this?". Whether they may get in is still decided by our own users table: the verified email
// must match someone who was invited, and then the usual PostVolley session cookie is started (see auth.signInByEmail).
// Setup per provider (client id, secret, redirect address): docs/sso.md.
const crypto = require("node:crypto");
const express = require("express");
const passport = require("passport");
const OAuth2Strategy = require("passport-oauth2");
const { Strategy: GoogleStrategy } = require("passport-google-oauth20");
const { Strategy: GitHubStrategy } = require("passport-github2");
const config = require("./config");
const auth = require("./auth");

const COOKIE = "pv_sso";
const truthy = (v) => v === true || v === "true";

const ready = {
  google: () => !!(config.sso.google.id && config.sso.google.secret),
  github: () => !!(config.sso.github.id && config.sso.github.secret),
  oidc: () => {
    const o = config.sso.oidc;
    return !!(o.id && o.secret && (o.issuer || (o.authorizationUrl && o.tokenUrl && o.userinfoUrl)));
  },
};
const LABEL = { google: () => "Google", github: () => "GitHub", oidc: () => config.sso.oidc.label || "SSO" };

/** What the sign-in page shows: one button per provider that is set up. */
const providers = () => Object.keys(ready).filter((id) => ready[id]()).map((id) => ({ id, label: LABEL[id]() }));

// ---- how each provider's answer becomes { email, verified, name }
const fromGoogle = (p) => ({ email: p.emails?.[0]?.value, verified: truthy(p._json?.email_verified ?? p.emails?.[0]?.verified), name: p.displayName });
const fromGitHub = (p) => {
  const list = (p.emails || []).filter((e) => truthy(e.verified)); // GitHub lets people add emails they have not proven: only verified ones count
  const e = list.find((x) => x.primary) || list[0];
  return { email: e?.value, verified: !!e, name: p.displayName || p.username };
};
const fromOidc = (p) => ({ email: p.email, verified: truthy(p.email_verified), name: p.name });

// ---- OpenID Connect: endpoints come from the issuer's discovery document (cached), or from the three OIDC_*_URL settings
let discovered = null;
async function oidcEndpoints() {
  const o = config.sso.oidc;
  if (o.authorizationUrl && o.tokenUrl && o.userinfoUrl) return { authorizationUrl: o.authorizationUrl, tokenUrl: o.tokenUrl, userinfoUrl: o.userinfoUrl };
  if (discovered?.issuer === o.issuer) return discovered.ep;
  const res = await fetch(`${o.issuer}/.well-known/openid-configuration`, { signal: AbortSignal.timeout(10000) });
  if (!res.ok) throw new Error(`Could not read ${o.issuer}/.well-known/openid-configuration (HTTP ${res.status}).`);
  const d = await res.json();
  const ep = { authorizationUrl: d.authorization_endpoint, tokenUrl: d.token_endpoint, userinfoUrl: d.userinfo_endpoint };
  if (!ep.authorizationUrl || !ep.tokenUrl || !ep.userinfoUrl) throw new Error("The SSO provider's discovery document is missing endpoints.");
  discovered = { issuer: o.issuer, ep };
  return ep;
}

const cache = new Map(); // provider -> { key, name }  (rebuilt if the settings change, which only tests do)
async function strategyFor(id) {
  const c = config.sso[id];
  const ep = id === "oidc" ? await oidcEndpoints() : null;
  const key = JSON.stringify([c, ep]);
  const hit = cache.get(id);
  if (hit && hit.key === key) return hit.name;
  const name = `pv-${id}-${cache.size}-${crypto.randomBytes(3).toString("hex")}`;
  const verify = (pick) => (accessToken, refreshToken, profile, done) => done(null, pick(profile));
  const base = { clientID: c.id, clientSecret: c.secret, callbackURL: "/set-per-request" };
  let strat;
  if (id === "google") strat = new GoogleStrategy(base, verify(fromGoogle));
  else if (id === "github") strat = new GitHubStrategy({ ...base, scope: ["user:email"] }, verify(fromGitHub));
  else {
    // OIDC is OAuth 2 plus a userinfo call, so the generic OAuth 2 strategy covers any provider.
    strat = new OAuth2Strategy({ ...base, authorizationURL: ep.authorizationUrl, tokenURL: ep.tokenUrl }, verify(fromOidc));
    strat.userProfile = (token, done) => {
      fetch(ep.userinfoUrl, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(10000) })
        .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`userinfo HTTP ${r.status}`))))
        .then((j) => done(null, j), done);
    };
  }
  passport.use(name, strat);
  if (hit) passport.unuse(hit.name);
  cache.set(id, { key, name });
  return name;
}

// ---- routes
const router = express.Router();
const SCOPE = { google: ["openid", "email", "profile"], github: ["user:email"], oidc: ["openid", "email", "profile"] };
const cookieOpts = (req, maxAge) => `Path=/api/auth/sso; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${req.secure ? "; Secure" : ""}`;
const back = (res, msg) => res.redirect(msg ? `/?sso_error=${encodeURIComponent(msg)}` : "/");
const callbackUrl = (req, id) => `${auth.baseUrl(req)}/api/auth/sso/${id}/callback`;
const known = (req, res, next) => (ready[req.params.provider]?.() ? next() : back(res, "That sign-in method is not set up on this server."));

router.get("/:provider", known, async (req, res) => {
  const id = req.params.provider, ip = req.ip || "unknown";
  try {
    if (auth.loginLimit.wait(ip)) return back(res, "Too many failed sign-ins. Try again later.");
    const name = await strategyFor(id);
    const state = crypto.randomBytes(24).toString("base64url");
    res.append("Set-Cookie", `${COOKIE}=${id}.${state}; ${cookieOpts(req, 600)}`);
    passport.authenticate(name, { session: false, state, scope: SCOPE[id], callbackURL: callbackUrl(req, id) })(req, res, () => back(res, "Sign-in could not start."));
  } catch (e) { back(res, e.message); }
});

router.get("/:provider/callback", known, async (req, res) => {
  const id = req.params.provider, ip = req.ip || "unknown";
  res.append("Set-Cookie", `${COOKIE}=; ${cookieOpts(req, 0)}`); // a state is good for one try
  try {
    const mine = (req.get("cookie") || "").split(";").map((x) => x.trim()).find((x) => x.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1) || "";
    const want = Buffer.from(`${id}.${req.query.state || ""}`), have = Buffer.from(mine);
    if (!req.query.state || want.length !== have.length || !crypto.timingSafeEqual(want, have)) { auth.loginLimit.fail(ip); return back(res, "The sign-in expired or came from somewhere else. Try again."); }
    if (req.query.error) return back(res, "Sign-in was cancelled.");
    const name = await strategyFor(id);
    passport.authenticate(name, { session: false, callbackURL: callbackUrl(req, id) }, (err, who) => {
      try {
        if (err || !who) throw Object.assign(new Error("The provider refused the sign-in. Try again."), { fail: true });
        if (!who.email || !who.verified) throw Object.assign(new Error("The provider did not give a verified email address, so PostVolley can't tell who you are."), { fail: true });
        auth.signInByEmail(req, res, who.email, who.name);
        auth.loginLimit.reset(ip);
        back(res);
      } catch (e) { if (e.fail || e.status === 403) auth.loginLimit.fail(ip); back(res, e.message); }
    })(req, res, () => back(res, "Sign-in failed."));
  } catch (e) { back(res, e.message); }
});

module.exports = { router, providers };
