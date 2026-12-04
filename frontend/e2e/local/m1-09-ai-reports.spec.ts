import { expect, test } from '@playwright/test';

import { ADMIN_URL, loginAdmin } from '../flows/helpers/ui';

/**
 * Local-only Playwright UX suite for Member 1 Issue 09 (AI-Powered Reports).
 * Intentionally placed in frontend/e2e/local/ so GitHub Actions CI does not run it.
 *
 * Run locally against emdad-demo:
 *   ADMIN_URL=http://localhost:8080 npx playwright test e2e/local/m1-09-ai-reports.spec.ts --workers=1
 */
test.describe('M1-09 AI-Powered Reports & API Keys (local browser UX)', () => {
  test('Reports & API Keys navigation, provider CRUD with masked keys, priority reorder persistence & template creation', async ({
    page,
  }) => {
    await loginAdmin(page);
    await page.goto(`${ADMIN_URL}/reports`);

    // 1. Verify clean 2-tab internal navigation: Reports & API Keys (old 19-report nav is gone!)
    const nav = page.getByRole('navigation', { name: 'Reports navigation' });
    await expect(nav.getByRole('link', { name: 'Reports' })).toBeVisible();
    await expect(nav.getByRole('link', { name: 'API Keys' })).toBeVisible();
    await expect(page.getByText('Warehouse Analysis')).toHaveCount(0);
    await expect(page.getByRole('heading', { name: /Built-in Reports/ })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Best-Selling Products' })).toBeVisible();

    // 2. Navigate to API Keys -> add 2 providers -> verify masked keys & priority reorder persists across reload
    await nav.getByRole('link', { name: 'API Keys' }).click();
    await expect(page).toHaveURL(/\/reports\/api-keys$/);
    await expect(page.getByRole('heading', { name: 'AI Provider API Keys' })).toBeVisible();

    const suffix = Date.now().toString(36).slice(-4).toUpperCase();
    const name1 = `Gemini E2E ${suffix}`;
    const name2 = `Groq E2E ${suffix}`;

    // Add Gemini
    await page.getByRole('button', { name: '+ Add New API Key' }).first().click();
    let dialog = page.locator('[role="dialog"]').last();
    await dialog.getByLabel('Provider Display Name').fill(name1);
    await dialog.getByLabel('API Key').fill('AIzaSyE2eTestSecretKey1234567890');
    await dialog.getByRole('button', { name: 'Save API key' }).click();
    await expect(page.getByText(name1)).toBeVisible();
    // Masked key shown, never full secret
    await expect(page.getByText('AIza••••••••7890').first()).toBeVisible();
    await expect(page.getByText('AIzaSyE2eTestSecretKey1234567890')).toHaveCount(0);

    // Add Groq
    await page.getByRole('button', { name: '+ Add New API Key' }).first().click();
    dialog = page.locator('[role="dialog"]').last();
    await dialog.getByLabel('AI Provider').selectOption('groq');
    await dialog.getByLabel('Provider Display Name').fill(name2);
    await dialog.getByLabel('API Key').fill('gsk_E2eTestGroqSecret0987654321');
    await dialog.getByRole('button', { name: 'Save API key' }).click();
    await expect(page.getByText(name2)).toBeVisible();

    // Move Groq up above Gemini & verify persistence after full page reload!
    const groqRow = page.locator('tbody tr', { hasText: name2 });
    await groqRow.getByRole('button', { name: 'Move up' }).click();
    await expect(page.getByText('Provider priority order saved.')).toBeVisible();

    await page.reload();
    await expect(page.getByText(name2)).toBeVisible();
    await expect(page.getByText(name1)).toBeVisible();
    const rowsAfterReload = await page.locator('tbody tr').allTextContents();
    const idxGroq = rowsAfterReload.findIndex((r) => r.includes(name2));
    const idxGemini = rowsAfterReload.findIndex((r) => r.includes(name1));
    expect(idxGroq).toBeGreaterThanOrEqual(0);
    expect(idxGemini).toBeGreaterThanOrEqual(0);
    expect(idxGroq).toBeLessThan(idxGemini);

    // Clean up both test providers
    for (const targetName of [name2, name1]) {
      const row = page.locator('tbody tr', { hasText: targetName });
      await row.getByRole('button', { name: 'Delete' }).click();
      await page.locator('[role="dialog"]').last().getByRole('button', { name: 'Delete' }).click();
      await expect(page.getByText(targetName)).toHaveCount(0);
    }

    // 3. Go back to Reports -> Create Report Template manually -> verify in My Custom Reports -> delete
    await nav.getByRole('link', { name: 'Reports' }).click();
    await page.getByRole('button', { name: 'Create Report Template' }).click();
    dialog = page.locator('[role="dialog"]').last();
    const tplName = `Weekly COD E2E ${suffix}`;
    await dialog.getByLabel('Template Name').fill(tplName);
    await dialog.getByLabel('Data Source (Entity)').selectOption('cod_records');
    await dialog
      .locator('textarea')
      .fill('Summarize COD amounts by client and highlight pending balances.');
    await dialog.getByRole('button', { name: 'Create template' }).click();
    await expect(page.getByText(tplName)).toBeVisible();

    // Open Generate Report modal -> verify Built-in + My Custom Reports + Custom AI Chat tab + Microphone button
    await page.getByRole('button', { name: 'Generate Report' }).click();
    dialog = page.locator('[role="dialog"]').last();
    await expect(dialog.getByText('Report Template')).toBeVisible();
    await dialog.getByRole('button', { name: 'Custom (AI Assistant)' }).click();
    await expect(dialog.getByRole('button', { name: 'Voice input microphone' })).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Generate', exact: true })).toBeDisabled();
    await dialog.getByRole('button', { name: 'Close' }).last().click();

    // Clean up test template
    const tplCard = page.locator('div', { hasText: tplName }).filter({ has: page.getByRole('button', { name: 'Delete' }) }).last();
    await tplCard.getByRole('button', { name: 'Delete' }).click();
    await page.locator('[role="dialog"]').last().getByRole('button', { name: 'Delete' }).click();
    await expect(page.getByText(tplName)).toHaveCount(0);
  });
});
