import { expect } from '@playwright/test';

export async function logIn(page, username, password = 'password') {
  await page.goto('/wp-login.php');
  // wp-login.php focuses and selects the username 200 ms after load. Wait for it, or the
  // password can be typed over the selected username.
  await expect(page.getByLabel('Username or Email Address')).toBeFocused();
  await page.getByLabel('Username or Email Address').fill(username);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Log In' }).click();
  // WooCommerce sends customers (e.g. subscribers) to My account instead of wp-admin.
  await expect(page).not.toHaveURL(/wp-login\.php/);
}
