export async function dismissOnboarding(page) {
  const skip = page.locator('.nv').getByRole('button', { name: 'Pular', exact: true }).first();
  try {
    await skip.waitFor({ state: 'visible', timeout: 5000 });
  } catch (error) {
    if (error.name !== 'TimeoutError') throw error;
    return;
  }
  await skip.click();
  await page.locator('.nv').waitFor({ state: 'hidden' });
}
