import * as h from '../_pa';
const { test, expect } = h;

// Page-specific cases (users-audit-backups) from docs/testing/04a/04b. Generated once from the catalogue; edit freely.
// Read-only against staging unless stated; any mutation uses QA- data only.

// ===== PA063 /users/warehouse_users — Warehouse users =====

  // covers: PA063.1
  test("[PA063.1] Create user each role (wh_manager, wh_operator, finance(accountant), viewer, inventory_controller) @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA063.1 (Warehouse users)", "Role-based nav differs", []);
    const c = await h.begin(page, info, 'admin', "/users/warehouse_users", { nav: false });
    h.manual('creating one user per role creates accounts (QA- prefix emails)');
  });

  // covers: PA063.2
  test("[PA063.2] Deactivate user → session ends, login refused @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA063.2 (Warehouse users)", "Even via Google sign-in", []);
    const c = await h.begin(page, info, 'admin', "/users/warehouse_users", { nav: false });
    h.manual('deactivating a user ends sessions; QA- user only');
  });

  // covers: PA063.3
  test("[PA063.3] Password reset by admin @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA063.3 (Warehouse users)", "Never displays password", []);
    const c = await h.begin(page, info, 'admin', "/users/warehouse_users", { nav: false });
    h.manual('admin password reset on a QA- user');
  });

  // covers: PA063.4
  test("[PA063.4] Worker profile creation @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA063.4 (Warehouse users)", "Appears in task assignment select", []);
    const c = await h.begin(page, info, 'admin', "/users/warehouse_users", {  });
    await h.shows(c, [/worker profile|ملف العامل/i]);
    
    h.healthy(c);
    h.partial('worker profile creation mutates user data');
  });

// ===== PA064 /users/client_users — Client users =====

  // covers: PA064.1
  test("[PA064.1] Create client_admin / client_staff; link company @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA064.1 (Client users)", "Login to client portal works with correct scope", []);
    const c = await h.begin(page, info, 'admin', "/users/client_users", { nav: false });
    h.manual('creating client users links to tenants; QA- only');
  });

  // covers: PA064.2
  test("[PA064.2] Worker profile column removed for clients @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA064.2 (Client users)", "Hidden (V-027)", []);
    const c = await h.begin(page, info, 'admin', "/users/client_users", {  });
    await h.absent(c, /worker profile|ملف العامل/i, 'worker-profile column must be removed for client users');
  });

// ===== PA065 /audit-logs — Audit logs =====

  // covers: PA065.1
  test("[PA065.1] Perform 10 audited actions → rows appear with correct actor/resource/before-after @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA065.1 (Audit logs)", "Yes", []);
    const c = await h.begin(page, info, 'admin', "/audit-logs", { nav: false });
    h.manual('performing 10 audited actions mutates staging; check audit row via API on QA- objects');
  });

  // covers: PA065.2
  test("[PA065.2] \"AUTH REFRESH REPLAY IDEMPOTENT\" noise @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA065.2 (Audit logs)", "Filtered/aggregated or explained (V-028)", []);
    const c = await h.begin(page, info, 'admin', "/audit-logs", {  });
    await h.absent(c, /AUTH[\s_.]REFRESH[\s_.]REPLAY[\s_.]IDEMPOTENT/i, 'internal refresh-replay noise must not appear as audit rows');
  });

  // covers: PA065.3
  test("[PA065.3] Export limits (500 rows / 90 d) @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA065.3 (Audit logs)", "Message when truncated", []);
    const c = await h.begin(page, info, 'admin', "/audit-logs", { desktopOnly: true });
    const e = await h.get('SUPERADMIN', '/audit-logs/export');
    expect(e.status).toBeLessThan(500);
    const p = await h.get('SUPERADMIN', '/audit-logs/policy');
    expect(p.status).toBeLessThan(300);
    h.partial('500-rows / 90-day export limit values asserted from policy once its shape is confirmed');
    expect(JSON.stringify(p.data)).toMatch(/500|90/);
  });

  // covers: PA065.4
  test("[PA065.4] View → diff JSON @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA065.4 (Audit logs)", "No secrets in before/after (SEC)", []);
    const c = await h.begin(page, info, 'admin', "/audit-logs", {  });
    const v = h.rows(c.page).first().getByRole('button', { name: /view|عرض/i }).or(h.rows(c.page).first());
    test.skip(!(await h.rows(c.page).first().isVisible().catch(() => false)), 'no audit rows');
    await v.click();
    await expect(c.page.getByText(/before|after|diff|قبل|بعد/i).first()).toBeVisible();
  });

// ===== PA066 /notifications — Notifications =====

  // covers: PA066.1
  test("[PA066.1] Mark one read / all read @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA066.1 (Notifications)", "Badge decrements", []);
    const c = await h.begin(page, info, 'admin', "/notifications", {  });
    await h.shows(c, [/mark.*read|قراءة/i]);
    
    h.healthy(c);
    h.partial('mark-read mutates notification state of the QA admin user');
  });

  // covers: PA066.2
  test("[PA066.2] Billing-cycle notifications for retired cycles @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA066.2 (Notifications)", "Not generated (A-07)", ["A-07"]);
    const c = await h.begin(page, info, 'admin', "/notifications", {  });
    await h.absent(c, /billing cycle|دورة الفوترة|renewal/i, 'retired billing-cycle notifications still shown');
  });

  // covers: PA066.3
  test("[PA066.3] Click notification opens target @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA066.3 (Notifications)", "Deep link", []);
    const c = await h.begin(page, info, 'admin', "/notifications", {  });
    await h.clickFirstRow(c, /.*/);
  });

  // covers: PA066.4
  test("[PA066.4] Realtime new notification @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA066.4 (Notifications)", "Badge increments", []);
    const c = await h.begin(page, info, 'admin', "/notifications", { nav: false });
    h.manual('needs a second session creating an event + realtime timing');
  });

// ===== PA067 /profile — Profile =====

  // covers: PA067.1
  test("[PA067.1] Change name; change password (policy ≥ 8 chars, wrong current, mismatch) @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA067.1 (Profile)", "Messages; old password stops working", []);
    const c = await h.begin(page, info, 'admin', "/profile", {  });
    await h.shows(c, [/current password|كلمة المرور الحالية/i, /new password|كلمة المرور الجديدة/i]);
    const np = c.page.locator('input[type="password"]').nth(1);
    // the form enforces the rule with native validation (minlength=8): "Please lengthen this text to 8 characters"
    await np.fill('short'); await np.blur();
    const rule = await np.evaluate((el: HTMLInputElement) => ({ min: el.minLength, tooShort: el.validity.tooShort, msg: el.validationMessage }));
    expect(rule.min >= 8 || rule.tooShort || /8/.test(rule.msg), `password < 8 chars must be rejected (minLength=${rule.min}, "${rule.msg}")`).toBeTruthy();
  });

  // covers: PA067.2
  test("[PA067.2] Photo upload type/size @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA067.2 (Profile)", "jpeg/png ≤ limit; bad file rejected", []);
    const c = await h.begin(page, info, 'admin', "/profile", {  });
    await h.shows(c, [/photo|avatar|صورة/i]);
    
    h.healthy(c);
    h.partial('upload edge cases (type/size) modify profile; control presence');
  });

  // covers: PA067.3
  test("[PA067.3] \"Auth group\" wording @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA067.3 (Profile)", "Understandable (V-029)", []);
    const c = await h.begin(page, info, 'admin', "/profile", {  });
    await h.absent(c, /auth group/i, 'wording "Auth group" is technical (V-obs)');
  });

// ===== PA068 /backups — Backups overview =====

  // covers: PA068.1
  test("[PA068.1] Create backup (cooldown honoured) @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA068.1 (Backups overview)", "Completed; file size >0; listed", []);
    const c = await h.begin(page, info, 'admin', "/backups", { desktopOnly: true });
    const cd = await h.get('SUPERADMIN', '/backups/manual-cooldown');
    expect(cd.status).toBeLessThan(300);
    h.partial('creating a backup is a heavy operation; cooldown endpoint verified (never create on shared staging without owner approval)');
  });

  // covers: PA068.2
  test("[PA068.2] Download with token (public route `GET /backups/:id/download?token=`) @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA068.2 (Backups overview)", "Token expiry/one-use enforced (SEC)", []);
    const c = await h.begin(page, info, 'admin', "/backups", { desktopOnly: true });
    const r = await (await h.api()).get('backups/00000000-0000-4000-8000-000000009999/download');
    expect([401, 403, 404], 'download without token must be refused, never 200').toContain(r.status());
    const r2 = await (await h.api()).get('backups/00000000-0000-4000-8000-000000009999/download', { params: { token: 'invalid' } });
    expect([401, 403, 404]).toContain(r2.status());
  });

  // covers: PA068.3
  test("[PA068.3] Restore on staging copy only with owner approval @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA068.3 (Backups overview)", "N/A unless approved", []);
    const c = await h.begin(page, info, 'admin', "/backups", { nav: false });
    h.manual('restore is forbidden by suite rules (never restore); owner-approved staging copy only');
  });

  // covers: PA068.4
  test("[PA068.4] Factory Reset guard @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA068.4 (Backups overview)", "Typed phrase + role + cooldown; never executed in tests", []);
    const c = await h.begin(page, info, 'admin', "/backups", {  });
    const fr = c.page.getByRole('button', { name: /factory reset|إعادة ضبط/i });
    if (await fr.count()) { await expect(fr.first(), 'factory reset must be guarded (disabled or confirm)').toBeVisible(); h.partial('guard dialog not triggered (never reset)'); }
    else h.partial('no factory reset control on this page');
  });

  // covers: PA068.5
  test("[PA068.5] Header buttons overlap tabs on tablet/mobile @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA068.5 (Backups overview)", "No overlap (V-030)", []);
    const c = await h.begin(page, info, 'admin', "/backups", { only: 'mobile' });
    const o = await c.page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(o).toBeLessThanOrEqual(1);
    const ov = await c.page.evaluate(() => {
      const els = Array.from(document.querySelectorAll('button,a[href],[role="tab"]')).filter((e) => (e as HTMLElement).offsetWidth > 0);
      let n = 0;
      for (let i = 0; i < els.length; i++) for (let j = i + 1; j < els.length; j++) {
        if (els[i].contains(els[j]) || els[j].contains(els[i])) continue;
        const a = els[i].getBoundingClientRect(), b = els[j].getBoundingClientRect();
        if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 4 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 4) n++;
      }
      return n;
    });
    expect(ov, 'header buttons overlap tabs (V-022/V-030)').toBe(0);
  });

// ===== PA069 /backups/schedules — Backup schedules =====

  // covers: PA069.1
  test("[PA069.1] Create daily schedule; next run correct; disable @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA069.1 (Backup schedules)", "Cron registered/unregistered", []);
    const c = await h.begin(page, info, 'admin', "/backups/schedules", {  });
    await h.shows(c, [/schedule|جدولة/i]);
    
    h.healthy(c);
    h.partial('create daily schedule mutates backup config; list verified');
  });

// ===== PA070 /backups/retention — Backup retention =====

  // covers: PA070.1
  test("[PA070.1] Preview numbers = what cleanup would delete @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA070.1 (Backup retention)", "Equal", []);
    const c = await h.begin(page, info, 'admin', "/backups/retention", { desktopOnly: true });
    const pv = await h.get('SUPERADMIN', '/backups/retention/preview');
    expect(pv.status).toBeLessThan(300);
    await h.shows(c, [/retention|الاحتفاظ/i]);
    h.partial('preview numbers vs actual cleanup needs a QA- backup set');
  });

  // covers: PA070.2
  test("[PA070.2] Run cleanup (on QA backups only) @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA070.2 (Backup retention)", "Confirm; deletes exactly preview candidates", []);
    const c = await h.begin(page, info, 'admin', "/backups/retention", { nav: false });
    h.manual('cleanup deletes backups — QA backups only; forbidden against real data');
  });

// ===== PA071 /backups/health — Backup health =====

  // covers: PA071.1
  test("[PA071.1] Health status vs critical event contradiction @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA071.1 (Backup health)", "Consistent (V-030)", []);
    const c = await h.begin(page, info, 'admin', "/backups/health", {  });
    const t = await h.bodyText(c.page);
    const ok = /healthy|ok|سليم/i.test(t), crit = /critical|حرج/i.test(t);
    expect(ok && crit, 'health status contradicts a critical event on the same page').toBeFalsy();
  });

  // covers: PA071.2
  test("[PA071.2] Evaluate alerts now @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA071.2 (Backup health)", "Creates/clears events", []);
    const c = await h.begin(page, info, 'admin', "/backups/health", {  });
    await h.shows(c, [/evaluate|alerts|تقييم/i, ]);
    
    h.healthy(c);
    h.partial('evaluate-now runs alert evaluation (side-effect: notifications)');
  });

// ===== PA072 /backups/google-drive — Backup — Google Drive (hidden UI) =====

  // covers: PA072.1
  test("[PA072.1] Direct URL @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA072.1 (Backup — Google Drive (hidden UI))", "No Drive controls visible; no error", []);
    const c = await h.begin(page, info, 'admin', "/backups/google-drive", {  });
    // hidden UI by design (GOOGLE_AUTH_UI_HIDDEN.md): the route must not crash or leak; Drive controls are NOT expected
    h.healthy(c);
    await h.noTechText(c);
  });

// ===== PA073 /backups/google-oauth-settings — Google OAuth settings (hidden UI) =====

  // covers: PA073.1
  test("[PA073.1] Direct URL @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA073.1 (Google OAuth settings (hidden UI))", "Hidden by default; documented in GOOGLE_AUTH_UI_HIDDEN.md", []);
    const c = await h.begin(page, info, 'admin', "/backups/google-oauth-settings", {  });
    h.healthy(c); // hidden UI by design: nothing to show, but no crash
    await h.absent(c, /client[_ ]?secret\s*[:=]\s*\S{8,}/i, 'OAuth secret must be masked');
  });
