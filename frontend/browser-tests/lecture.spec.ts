import { disableLessonGuides } from './helpers/lessonGuides';
import { readFileSync } from 'node:fs';
import {
  constants,
  createPrivateKey,
  generateKeyPairSync,
  privateDecrypt,
  publicEncrypt,
} from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';

test.beforeEach(async ({ context }) => disableLessonGuides(context));

const references = JSON.parse(
  readFileSync(
    new URL('../src/engine/__vectors__/reference-vectors.json', import.meta.url),
    'utf8',
  ),
);
const ref = references.keys[0];

async function showAll(page: Page) {
  await page.getByRole('button', { name: 'Show all', exact: true }).click();
}
/** The numbers panel starts folded into one line; open it before typing. */
async function change(page: Page) {
  await page.getByRole('button', { name: 'Change the numbers' }).first().click();
}
const resultText = (page: Page) => page.locator('div.result, p.result').last();

const decrypt = async (page: Page, key = 'demo-alice') => {
  await page.getByLabel('Decrypt with the private key of').selectOption(key);
  await page.getByRole('button', { name: 'Decrypt', exact: true }).click();
};
const verifyWith = async (page: Page, key: string) => {
  await page.getByLabel('Verify with the public key of').selectOption(key);
  await page.getByRole('button', { name: 'Verify signature' }).click();
};

test('the home page is a course map with fifteen lessons in order', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Learn RSA, one step at a time' })).toBeVisible();
  await expect(page.locator('ol.cards li')).toHaveCount(15);
  await page.getByRole('link', { name: 'Start with lesson 1' }).click();
  await expect(page).toHaveURL(/\/lecture\/start$/);
  await page.getByRole('link', { name: /Next lesson/ }).click();
  await expect(page).toHaveURL(/\/lecture\/gcd$/);
  await page.getByRole('link', { name: /Next lesson/ }).click();
  await expect(page).toHaveURL(/\/lecture\/inverse$/);
  await page.getByRole('link', { name: /Previous/ }).click();
  await expect(page).toHaveURL(/\/lecture\/gcd$/);
  expect(errors).toEqual([]);
});

test('every lesson opens without errors and has a title', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  for (const path of [
    'start',
    'gcd',
    'inverse',
    'power',
    'primality',
    'crt',
    'rsa',
    'why',
    'signatures',
    'factoring',
    'small-e',
    'guessing',
    'keys',
    'messages',
    'practice',
  ]) {
    await page.goto(`/lecture/${path}`);
    await expect(page.locator('main h1')).toBeVisible();
  }
  expect(errors).toEqual([]);
});

test('GCD table matches the lecture example one row at a time', async ({ page }) => {
  await page.goto('/lecture/gcd');
  await expect(page.locator('table.grid tbody tr')).toHaveCount(1);
  await expect(page.getByText('Step 1 of 11')).toBeVisible();
  await page.getByRole('button', { name: 'Next step →' }).click();
  await expect(page.locator('table.grid tbody tr')).toHaveCount(2);
  await showAll(page);
  await expect(page.locator('table.grid tbody tr')).toHaveCount(11);
  await expect(page.locator('.result')).toContainText('gcd(1970, 1066) = 2');
});

test('slow playback fills the table by itself, can be paused and resumed', async ({ page }) => {
  await page.clock.install();
  await page.goto('/lecture/gcd');
  const rows = page.locator('table.grid tbody tr');
  await page.getByRole('button', { name: 'Play slowly' }).click();
  await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible();
  await page.clock.fastForward(1700);
  await expect(rows).toHaveCount(2);
  await page.getByRole('button', { name: 'Pause' }).click();
  await page.clock.fastForward(8000);
  await expect(rows).toHaveCount(2);
  await page.getByRole('button', { name: 'Play slowly' }).click();
  await page.clock.fastForward(1700);
  await expect(rows).toHaveCount(3);
});

test('Extended Euclid draws the Q, A1–A3, B1–B3 table for 550⁻¹ mod 1759', async ({ page }) => {
  await page.goto('/lecture/inverse');
  await expect(page.locator('table.grid tbody tr')).toHaveCount(1);
  await showAll(page);
  const rows = await page
    .locator('table.grid tbody tr')
    .evaluateAll((trs) =>
      trs.map((tr) => [...tr.querySelectorAll('td')].map((td) => td.textContent)),
    );
  expect(rows).toEqual([
    ['—', '1', '0', '1759', '0', '1', '550'],
    ['3', '0', '1', '550', '1', '−3', '109'],
    ['5', '1', '−3', '109', '−5', '16', '5'],
    ['21', '−5', '16', '5', '106', '−339', '4'],
    ['1', '106', '−339', '4', '−111', '355', '1'],
  ]);
  await expect(page.locator('td.answer')).toHaveText('355');
  await expect(page.locator('.result')).toContainText('550−1 mod 1759 = 355');
});

test('an inverse that does not exist is explained', async ({ page }) => {
  await page.goto('/lecture/inverse');
  await change(page);
  await page.getByLabel('m (the modulus)').fill('12');
  await page.getByLabel('b (find its inverse)').fill('8');
  await page.getByRole('button', { name: 'Calculate' }).click();
  await showAll(page);
  await expect(page.locator('.result')).toContainText('no inverse');
});

test('the exponentiation table is drawn like Table 9.3 and fills column by column', async ({
  page,
}) => {
  await page.goto('/lecture/power?a=7&b=560&n=561');
  await page.getByRole('tab', { name: /exponentiation algorithm/i }).click();
  await expect(page.locator('table.horizontal td:not(.ghost)')).toHaveCount(4);
  await showAll(page);
  const table = await page
    .locator('table.horizontal tr')
    .evaluateAll((trs) => trs.map((tr) => [...tr.children].map((cell) => cell.textContent)));
  expect(table).toEqual([
    ['i', '9', '8', '7', '6', '5', '4', '3', '2', '1', '0'],
    ['bᵢ', '1', '0', '0', '0', '1', '1', '0', '0', '0', '0'],
    ['c', '1', '2', '4', '8', '17', '35', '70', '140', '280', '560'],
    ['f', '7', '49', '157', '526', '160', '241', '298', '166', '67', '1'],
  ]);
  await expect(page.locator('.result')).toContainText('561 = 1');
});

test('RSA by hand shows squaring, simplifying and multiplying: 88^7 mod 187 = 11', async ({
  page,
}) => {
  await page.goto('/lecture/rsa');
  await expect(page.getByText('n = p × q = 17 × 11 = 187')).toBeVisible();
  await expect(page.getByText('{7, 187}', { exact: true })).toBeVisible();
  await expect(page.getByText('{23, 187}', { exact: true })).toBeVisible();
  await page.getByRole('tab', { name: '2 · Encrypt' }).click();
  const lines = page.locator('.hand ol.lines li');
  await expect(lines.nth(1)).toContainText('7744');
  await expect(lines.nth(1)).toContainText('77');
  await expect(lines.nth(2)).toContainText('5929');
  await expect(lines.nth(2)).toContainText('132');
  await expect(lines.nth(3)).toContainText('88 × 77 = 6776');
  await expect(lines.nth(4)).toContainText('44 × 132 = 5808');
  await expect(page.locator('.hand .result strong')).toHaveText('11');
  await page.getByRole('button', { name: 'Next: decrypt →' }).click();
  await expect(page.locator('.hand .result strong')).toHaveText('88');
  await expect(page.getByText('we got the original message back')).toBeVisible();
});

test('RSA explains a bad choice and accepts a new key', async ({ page }) => {
  await page.goto('/lecture/rsa');
  await change(page);
  await page.getByLabel('p (prime)').fill('15');
  await page.getByRole('button', { name: 'Calculate' }).click();
  await expect(page.getByRole('alert')).toContainText('p = 15 is not prime');
  await page.getByLabel('p (prime)').fill('61');
  await page.getByLabel('q (prime)').fill('53');
  await page.getByLabel('e (public exponent)').fill('17');
  await page.getByLabel('M (message number', { exact: false }).fill('65');
  await page.getByRole('button', { name: 'Calculate' }).click();
  await expect(page.getByText('{2753, 3233}', { exact: true })).toBeVisible();
  await page.getByRole('tab', { name: '2 · Encrypt' }).click();
  await expect(page.locator('.hand .result strong')).toHaveText('2790');
});

test('Miller–Rabin follows the lecture examples', async ({ page }) => {
  await page.goto('/lecture/primality');
  await expect(page.locator('ol.mr-steps > li')).toHaveCount(1);
  await showAll(page);
  await expect(page.locator('div.result')).toContainText('Maybe prime');
  await page.getByRole('button', { name: /n = 221, a = 5/ }).click();
  await showAll(page);
  await expect(page.locator('div.result.bad')).toContainText('Composite');
  await expect(page.locator('ol.mr-steps')).toContainText('112');
  await expect(page.locator('ol.mr-steps')).toContainText('168');
  await change(page);
  await page.getByLabel('n (odd, at least 5)').fill('28');
  await page.getByRole('button', { name: 'Calculate' }).click();
  await expect(page.getByRole('alert')).toContainText('even');
});

test('CRT rebuilds A from its residues and speeds up RSA decryption', async ({ page }) => {
  await page.goto('/lecture/crt');
  await showAll(page);
  await expect(resultText(page)).toContainText('A ≡ 52 (mod 105)');
  await change(page);
  await page.getByLabel('Moduli m₁, m₂, … (pairwise relatively prime)').fill('6, 9');
  await page.getByRole('button', { name: 'Calculate' }).click();
  await expect(page.getByRole('alert')).toContainText('gcd(6, 9) = 3');
  await page.getByRole('tab', { name: 'Faster RSA decryption' }).click();
  await showAll(page);
  await expect(resultText(page)).toContainText('M = 88');
  await expect(resultText(page)).toContainText('same 88');
});

test('Why RSA works: two facts, then the proof with real numbers', async ({ page }) => {
  await page.goto('/lecture/why');
  await expect(page.getByText('φ(187) = 16 × 10 = 160')).toBeVisible();
  await showAll(page);
  await expect(page.locator('ol.mr-steps')).toContainText('1 + 1 × 160');
  await expect(page.locator('ol.mr-steps')).toContainText('the original message');
});

test('Signatures verify, and a forged message is rejected', async ({ page }) => {
  await page.goto('/lecture/signatures');
  await showAll(page);
  await expect(page.locator('p.ok')).toContainText('the signature fits this message');
  await change(page);
  await page.getByLabel('Message Alice receives').fill('89');
  await page.getByRole('button', { name: 'Calculate' }).click();
  await showAll(page);
  await expect(page.locator('p.warn')).toContainText('does not belong');
});

test('Attack 1 factors n and reads the message, including a 40-bit key', async ({ page }) => {
  await page.goto('/lecture/factoring');
  await showAll(page);
  await expect(page.locator('.result.bad')).toContainText('The message was 88');
  await page.getByRole('button', { name: 'Small key (40 bits)' }).click();
  await showAll(page);
  await expect(page.locator('.result.bad')).toContainText('The message was 123456');
});

test('Attack 2 recovers M from three ciphertexts with e = 3', async ({ page }) => {
  await page.goto('/lecture/small-e');
  await showAll(page);
  await expect(page.locator('.result.bad')).toContainText('Recovered M = 100');
  await change(page);
  await page.getByLabel('The recipients’ moduli (pairwise relatively prime)').fill('187, 187, 667');
  await page.getByRole('button', { name: 'Calculate' }).click();
  await expect(page.getByRole('alert')).toContainText('gcd(187, 187)');
});

test('Attack 3 matches the ciphertext; textbook repeats, OAEP differs', async ({ page }) => {
  await page.goto('/lecture/guessing');
  await showAll(page);
  await expect(page.locator('li.hit')).toContainText('equals C');
  await page.getByText('The defence: random padding (OAEP)').click();
  await page.getByRole('button', { name: /Encrypt “YES” twice/ }).click();
  const lines = page.locator('.collapse-body p.num');
  await expect(lines).toHaveCount(4);
  const [a, b, c, d] = (await lines.allTextContents()).map((text) => text.replace(/^\w+: /, ''));
  expect(a).toBe(b);
  expect(c).not.toBe(d);
  await expect(page.getByText('Identical: an attacker can compare guesses.')).toBeVisible();
  await expect(page.getByText(/Different every time/)).toBeVisible();
});

test('Keys: demo keys are listed, a key can be made by hand and appears under My keys', async ({
  page,
}) => {
  await page.goto('/lecture/keys');
  await expect(page.getByText('Practice keys (not secret)')).toBeVisible();
  await page.getByText('Make a tiny practice key by hand (p, q, e)').click();
  await page.getByRole('button', { name: 'Save as one of my keys' }).click();
  await expect(page.getByRole('status')).toContainText('too small to lock messages');
  await expect(page.getByRole('status')).not.toContainText('d =');
  await expect(page.locator('ul.keylist .keycard').first()).toContainText('Practice key');
  await expect(page.locator('ul.keylist .keycard').first()).toContainText('This tab only');
  await page.getByLabel('p (prime)').fill('15');
  await page.getByRole('button', { name: 'Save as one of my keys' }).click();
  await expect(page.getByRole('alert')).toContainText('not prime');
});

test('Contacts: add a public key, then it can be verified', async ({ page }) => {
  await page.goto('/lecture/keys?tab=people');
  const pub = JSON.stringify({ format: 'rsa-lab-public-v2', name: 'Sami', n: ref.n, e: ref.e });
  await page.getByLabel('Their RSA public key').fill(pub);
  await page.getByRole('button', { name: 'Add contact' }).click();
  await expect(page.getByRole('status').first()).toContainText('Added Sami');
  const card = page.locator('ul.keylist .keycard', { hasText: 'Sami' });
  await expect(card).toContainText('Not checked yet');
  await card.getByLabel(/The fingerprint matches/).check();
  await expect(card.locator('.badge.on')).toHaveText('Checked');
  await page.getByLabel('Their RSA public key').fill('{"hello": 1}');
  await page.getByRole('button', { name: 'Add contact' }).click();
  await expect(page.getByRole('alert')).toContainText('public keys only');
});

test('Messages: encrypt for Alice, then decrypt with a chosen key', async ({ page }) => {
  await page.goto('/lecture/messages');
  await page.getByLabel('Message to encrypt').fill('Meet at 5 · مرحبا');
  await page.getByRole('button', { name: 'Encrypt message' }).click();
  // a standard JWE: five base64url parts, with nothing special to this app
  await expect(page.locator('#envelope-out')).toHaveValue(/^eyJ[\w-]+(\.[\w-]+){4}$/);
  await page.getByRole('button', { name: 'Try decrypting it →' }).click();
  // no key is picked for the reader
  await expect(page.getByLabel('Decrypt with the private key of')).toHaveValue('');
  await expect(page.getByRole('button', { name: 'Decrypt', exact: true })).toBeDisabled();
  await decrypt(page, 'demo-bob');
  await expect(page.getByRole('alert')).toContainText('This private key cannot open this message');
  await expect(page.locator('.recovered')).toHaveCount(0);
  await decrypt(page);
  await expect(page.locator('.recovered')).toHaveText('Meet at 5 · مرحبا');
  await expect(page.getByText('Not signed: nothing here proves who sent it.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Verify the signature' })).toHaveCount(0);
});

for (const method of [/Hybrid/, /RSA with OAEP padding/, /Textbook RSA/])
  test(`Messages: encrypt and sign with ${method.source}, then decrypt and verify`, async ({
    page,
  }) => {
    await page.goto('/lecture/messages');
    await page.getByLabel('Encrypt and sign').check();
    await page.getByLabel('Sign with the private key of').selectOption('demo-bob');
    await page.getByLabel(method).check();
    await page.getByLabel('Message to encrypt').fill('Signed by Bob · مرحبا');
    await page.getByRole('button', { name: 'Sign and encrypt message' }).click();
    await page.getByRole('button', { name: 'Try decrypting it →' }).click();
    await decrypt(page);
    await expect(page.locator('.recovered')).toHaveText('Signed by Bob · مرحبا');
    // decrypting never verifies by itself
    await expect(page.getByText('The signature has not been checked yet')).toBeVisible();
    await expect(page.locator('.sigline')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Verify signature' })).toBeDisabled();
    await verifyWith(page, 'demo-alice');
    await expect(page.locator('.sigline.bad')).toContainText('Not valid with the key of Alice');
    await page.getByLabel('Verify with the public key of').selectOption('demo-bob');
    await expect(page.locator('.sigline')).toHaveCount(0);
    await verifyWith(page, 'demo-bob');
    await expect(page.locator('.sigline')).toContainText('Valid with the practice key Bob');
  });

test('Messages: sign only, then verify without any private key', async ({ page }) => {
  await page.goto('/lecture/messages');
  await page.getByLabel('Sign only').check();
  await expect(page.getByLabel('Who is it for?')).toHaveCount(0);
  await expect(page.getByLabel(/Textbook RSA/)).toHaveCount(0);
  await page.getByLabel('Sign with the private key of').selectOption('demo-bob');
  await page.getByLabel('Message to sign').fill('Public notice');
  await page.getByRole('button', { name: 'Sign message' }).click();
  await expect(page.getByText('Signed, not encrypted.')).toBeVisible();
  const signed = await page.locator('#envelope-out').inputValue();
  expect(signed).toMatch(/^eyJ[\w-]+(\.[\w-]+){2}$/);
  expect(Buffer.from(signed.split('.')[1], 'base64url').toString()).toBe('Public notice');
  await page.getByRole('button', { name: 'Try verifying it →' }).click();
  await expect(page.getByLabel('Decrypt with the private key of')).toHaveCount(0);
  await page.getByRole('button', { name: 'Read message' }).click();
  await expect(page.locator('.recovered')).toHaveText('Public notice');
  await verifyWith(page, 'demo-bob');
  await expect(page.locator('.sigline')).toContainText('Valid with the practice key Bob');
  // the same signature on changed words
  const parts = signed.split('.');
  parts[1] = Buffer.from('Public notice, changed').toString('base64url');
  await page.getByLabel('Message you received').fill(parts.join('.'));
  await page.getByRole('button', { name: 'Read message' }).click();
  await verifyWith(page, 'demo-bob');
  await expect(page.locator('.sigline.bad')).toBeVisible();
});

test('Messages: a file can be signed without encrypting it', async ({ page }) => {
  await page.goto('/lecture/messages');
  await page.getByLabel('Sign only').check();
  await page.getByRole('tab', { name: 'A file' }).click();
  await page.locator('#msg-file').setInputFiles({
    name: 'note.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('file contents 123'),
  });
  await page.getByRole('button', { name: 'Sign file' }).click();
  await page.getByRole('button', { name: 'Try verifying it →' }).click();
  await page.getByRole('button', { name: 'Read message' }).click();
  await expect(page.getByText('The file is')).toContainText('note.pdf');
  await verifyWith(page, 'demo-alice');
  await expect(page.locator('.sigline')).toContainText('Valid with the practice key Alice');
});

test('Messages: a long OAEP message is split into blocks and opened again', async ({ page }) => {
  await page.goto('/lecture/messages');
  await page.getByLabel(/RSA with OAEP padding/).check();
  const long = 'Block by block. '.repeat(25); // 400 bytes: 190 + 190 + 20
  await page.getByLabel('Message to encrypt').fill(long);
  await expect(page.getByText('400 of 100,000 bytes · 3 blocks')).toBeVisible();
  await page.getByRole('button', { name: 'Encrypt message' }).click();
  const ciphertext = await page.locator('#envelope-out').inputValue();
  expect(Buffer.from(ciphertext, 'base64')).toHaveLength(3 * 256);
  await page.getByText('What just happened?').click();
  await expect(page.getByText(/cut into 3 blocks of up to 190 bytes/)).toBeVisible();
  await page.getByRole('button', { name: 'Try decrypting it →' }).click();
  await decrypt(page);
  await expect(page.locator('.recovered')).toHaveText(long);
  // one bit changed in the second block: refused, nothing shown
  const changed = Buffer.from(ciphertext, 'base64');
  changed[300] ^= 1;
  await page.getByLabel('Message you received').fill(changed.toString('base64'));
  await decrypt(page);
  await expect(page.getByText('Part of this message was changed')).toBeVisible();
  await expect(page.locator('.recovered')).toHaveCount(0);
});

test('Messages: a long textbook message is cut into blocks and opened again', async ({ page }) => {
  await page.goto('/lecture/messages');
  await page.getByLabel(/Textbook RSA/).check();
  const long = 'Textbook RSA, block by block. '.repeat(170); // 5,100 bytes = 20 blocks of 255
  await page.getByLabel('Message to encrypt').fill(long);
  await expect(page.getByText('5,100 of 100,000 bytes · 20 blocks')).toBeVisible();
  await page.getByRole('button', { name: 'Encrypt message' }).click();
  const ciphertext = await page.locator('#envelope-out').inputValue();
  expect(Buffer.from(ciphertext, 'base64')).toHaveLength(20 * 256);
  await page.getByRole('button', { name: 'Try decrypting it →' }).click();
  await decrypt(page);
  await expect(page.locator('.recovered')).toHaveText(long);
  // past the text box limit: explained, and cannot be sent
  await page.getByRole('tab', { name: 'Send' }).click();
  await page.getByLabel('Message to encrypt').fill('x'.repeat(100_001));
  await expect(page.getByRole('alert')).toContainText('at most 100000 bytes');
  await expect(page.getByRole('button', { name: 'Encrypt message' })).toBeDisabled();
});

test('Messages: a full 100,000-byte OAEP message opens again', async ({ page }) => {
  test.slow();
  await page.goto('/lecture/messages');
  await page.getByLabel(/RSA with OAEP padding/).check();
  const long = 'abcdefghij'.repeat(10_000);
  await page.getByLabel('Message to encrypt').fill(long);
  await expect(page.getByText('100,000 of 100,000 bytes · 527 blocks')).toBeVisible();
  await page.getByRole('button', { name: 'Encrypt message' }).click();
  await page.getByRole('button', { name: 'Try decrypting it →' }).click();
  await decrypt(page);
  await expect(page.locator('.recovered')).toHaveText(long, { timeout: 45_000 });
});

test('Messages: a message too long for OAEP blocks is explained and cannot be sent', async ({
  page,
}) => {
  await page.goto('/lecture/messages');
  await page.getByLabel(/RSA with OAEP padding/).check();
  await page.getByLabel('Message to encrypt').fill('x'.repeat(100_001));
  await expect(page.getByRole('alert')).toContainText('at most 100000 bytes');
  await expect(page.getByRole('button', { name: 'Encrypt message' })).toBeDisabled();
});

test('Messages: a file is encrypted and decrypted again', async ({ page }) => {
  await page.goto('/lecture/messages');
  await page.getByRole('tab', { name: 'A file' }).click();
  await page.getByLabel('File to encrypt (up to 25 MiB)').setInputFiles({
    name: 'note.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('file contents 123'),
  });
  await page.getByRole('button', { name: 'Encrypt file' }).click();
  await expect(page.locator('#envelope-out')).toHaveValue(/^eyJ/);
  await page.getByRole('button', { name: 'Try decrypting it →' }).click();
  await decrypt(page);
  await expect(page.getByText('Decrypted the file')).toContainText('note.txt');
  await expect(page.getByRole('button', { name: 'Save the file' })).toBeVisible();
});

test('Practice: a wrong answer, a hint, the steps and a correct answer', async ({ page }) => {
  await page.goto('/lecture/practice');
  const first = page.locator('li.question').first();
  await first.getByLabel('Your answer').fill('3');
  await first.getByRole('button', { name: 'Check' }).click();
  await expect(first.locator('.verdict')).toContainText('Not quite');
  await first.getByText('Hint', { exact: true }).click();
  await expect(first).toContainText('gcd(a, b) = gcd(b, a mod b)');
  await first.getByText('Show the steps and the answer').click();
  await expect(first.locator('table.grid tbody tr')).toHaveCount(11);
  await first.getByLabel('Your answer').fill('2');
  await first.getByRole('button', { name: 'Check' }).click();
  await expect(first.locator('.verdict')).toContainText('Correct');
  await expect(page.getByText('1 of 9 correct')).toBeVisible();
});

test('the course map works on a phone and nothing scrolls sideways', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  for (const path of [
    '/',
    '/lecture/inverse',
    '/lecture/power',
    '/lecture/rsa',
    '/lecture/crt',
    '/lecture/factoring',
    '/lecture/keys',
    '/lecture/messages',
    '/lecture/practice',
  ]) {
    await page.goto(path);
    await expect(page.locator('main')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  }
  await page.goto('/lecture/gcd');
  await page.getByText('Course map', { exact: true }).click();
  await page.locator('.map-toggle').getByRole('link', { name: 'Inverse mod m' }).click();
  await expect(page).toHaveURL(/\/lecture\/inverse$/);
});

test('the numbers panel is folded, opens on request and folds again with the new numbers', async ({
  page,
}) => {
  await page.goto('/lecture/gcd');
  await expect(page.locator('.numbers-bar')).toContainText('a = 1970, b = 1066');
  await expect(page.getByLabel('a', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Change the numbers' }).click();
  await page.getByLabel('a', { exact: true }).fill('48');
  await page.getByLabel('b', { exact: true }).fill('18');
  await page.getByRole('button', { name: 'Calculate' }).click();
  await expect(page.locator('.numbers-bar')).toContainText('a = 48, b = 18');
  await showAll(page);
  await expect(page.locator('.result')).toContainText('gcd(48, 18) = 6');
  // A mistake keeps the panel open so the message is next to the fields.
  await page.getByRole('button', { name: 'Change the numbers' }).click();
  await page.getByLabel('b', { exact: true }).fill('abc');
  await page.getByRole('button', { name: 'Calculate' }).click();
  await expect(page.getByRole('alert')).toContainText('whole number');
  await expect(page.getByLabel('b', { exact: true })).toBeVisible();
});

test('every lesson has a short idea, why you need it, and a words list; the tab title follows', async ({
  page,
}) => {
  await page.goto('/lecture/gcd');
  await expect(page.locator('.idea')).toContainText('biggest number that divides both');
  await expect(page.locator('.used-for')).toContainText('Why you need it');
  await expect(page).toHaveTitle(/Greatest common divisor · RSAcademy/);
  await page.getByText('Words you need').click();
  await expect(page.locator('.words dt', { hasText: 'Relatively prime' })).toBeVisible();
});

test('the big picture is a five-step animation with clear buttons', async ({ page }) => {
  await page.goto('/lecture/start');
  const next = page.getByRole('button', { name: 'Next step →' });
  await expect(page.getByText('Picture 1 of 5')).toBeVisible();
  await expect(page.locator('.explain')).toContainText('Bob makes two keys');
  await next.click();
  await expect(page.locator('.explain')).toContainText('Bob shares his public key');
  await next.click();
  await next.click();
  await expect(page.locator('.explain')).toContainText('Eve sees 11 go by');
  await next.click();
  await expect(page.locator('.explain')).toContainText('Bob unlocks it');
  const finished = page.getByRole('button', { name: 'Finished' });
  await expect(finished).toBeDisabled();
  await finished.focus();
  await expect(finished).toBeFocused();
  await page.getByRole('button', { name: '← Back' }).click();
  await expect(page.getByText('Picture 4 of 5')).toBeVisible();
  await expect(page.getByRole('link', { name: /Next lesson/ })).toHaveAttribute(
    'href',
    '/lecture/gcd',
  );
});

test('the Next step button stays on screen while a long table grows', async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 700 });
  await page.goto('/lecture/gcd');
  await showAll(page);
  const next = page.getByRole('button', { name: /Next step|Finished/ });
  await page.mouse.wheel(0, 450);
  await expect
    .poll(async () => {
      const box = await next.boundingBox();
      return box !== null && box.y > 0 && box.y + box.height <= 700;
    })
    .toBe(true);
});

test('RSA by hand explains each step in plain words and animates lock and unlock', async ({
  page,
}) => {
  await page.goto('/lecture/rsa');
  await expect(page.locator('.rsa-step .plain').first()).toContainText('Pick two prime numbers');
  await expect(page.locator('svg.rsaflow')).toHaveAttribute('aria-label', /ready to be sent/);
  await page.getByRole('button', { name: 'Next: encrypt →' }).click();
  await expect(page.locator('svg.rsaflow')).toHaveAttribute('aria-label', /turns 88 into 11/);
  await page.getByRole('button', { name: 'Next: decrypt →' }).click();
  await expect(page.locator('svg.rsaflow')).toHaveAttribute('aria-label', /turns 11 back into 88/);
});

test('each lesson ends with a try-it link to the matching practice question', async ({ page }) => {
  await page.goto('/lecture/inverse');
  await page.getByRole('link', { name: /Try a practice question/ }).click();
  await expect(page).toHaveURL(/practice\?q=inverse$/);
  await expect(page.locator('li.question:not([hidden]) h3')).toContainText('Inverse mod m');
});

test('CRT example button works even when the residues mode is selected', async ({ page }) => {
  await page.goto('/lecture/crt');
  await page.getByRole('button', { name: 'Change the numbers' }).click();
  await page.getByLabel('the residues').check();
  await page.getByLabel('Residues a₁, a₂, … (one per modulus)').fill('2, 2, 2');
  await page.getByRole('button', { name: 'Use the lecture example' }).click();
  await showAll(page);
  await expect(page.locator('ol.mr-steps')).toContainText('Start with A = 52');
  await expect(resultText(page)).toContainText('A ≡ 52 (mod 105)');
});

test('tabs follow the keyboard pattern and have a labelled panel', async ({ page }) => {
  await page.goto('/lecture/keys');
  const mine = page.getByRole('tab', { name: 'My keys' });
  const people = page.getByRole('tab', { name: /Other people’s keys/ });
  await expect(mine).toHaveAttribute('aria-selected', 'true');
  await expect(mine).toHaveAttribute('tabindex', '0');
  await expect(people).toHaveAttribute('tabindex', '-1');
  await mine.focus();
  await page.keyboard.press('ArrowRight');
  await expect(people).toHaveAttribute('aria-selected', 'true');
  await expect(people).toBeFocused();
  await page.keyboard.press('Home');
  await expect(mine).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('End');
  await expect(people).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('ArrowRight');
  await expect(mine).toHaveAttribute('aria-selected', 'true');
  const panel = page.getByRole('tabpanel');
  await expect(panel).toHaveAttribute('aria-labelledby', await mine.getAttribute('id'));
  await expect(await mine.getAttribute('aria-controls')).toBe(await panel.getAttribute('id'));
});

test('an encrypted result goes away once it no longer matches the form', async ({ page }) => {
  await page.goto('/lecture/messages');
  await page.getByRole('button', { name: 'Encrypt message' }).click();
  await expect(page.locator('div.result').first()).toContainText('Only Alice’s private key');
  await page.getByLabel('Who is it for?').selectOption('demo-bob');
  await expect(page.locator('#envelope-out')).toHaveCount(0);
  // going back shows the result that still matches
  await page.getByLabel('Who is it for?').selectOption('demo-alice');
  await expect(page.locator('#envelope-out')).toBeVisible();
  await page.locator('#msg-text').fill('something else');
  await expect(page.locator('#envelope-out')).toHaveCount(0);
});

test('GCD lets the student check an answer', async ({ page }) => {
  await page.goto('/lecture/gcd');
  await page.getByLabel(/Work it out on paper/).fill('3');
  await page.getByRole('button', { name: 'Check', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Not quite' })).toBeVisible();
  await page.getByLabel(/Work it out on paper/).fill('2');
  await page.getByRole('button', { name: 'Check', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Correct' })).toBeVisible();
});

test('Extended Euclid says A1 and B1 can be skipped, and the contents menu collapses', async ({
  page,
}) => {
  await page.goto('/lecture/inverse');
  await expect(page.getByText('You can skip A1 and B1.')).toBeVisible();
  await page.getByRole('button', { name: 'Next step →' }).click();
  await page.getByRole('button', { name: 'Hide A1 and B1' }).click();
  await expect(page.locator('table.eea th', { hasText: 'A1' })).toBeHidden();
  const rail = page.getByRole('navigation', { name: 'Course map' }).first();
  await page.getByRole('button', { name: 'Hide contents' }).click();
  await expect(rail).toBeHidden();
  await page.getByRole('button', { name: 'Show contents' }).click();
  await expect(rail).toBeVisible();
});

for (const width of [375, 1280, 1920]) {
  test(`expanded references and lesson endings stay contained at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1000 });
    await page.addInitScript(() => localStorage.setItem('rsa-lab-rail', 'closed'));
    for (const path of ['start', 'inverse']) {
      await page.goto(`/lecture/${path}`);
      await page.getByText('Words you need', { exact: true }).click();
      const article = page.locator('.lesson-article');
      const notes = page.getByRole('complementary', { name: 'Lesson reference' });
      await expect(notes).toBeVisible();
      const articleBox = (await article.boundingBox())!;
      const notesBox = (await notes.boundingBox())!;
      const navBox = (await page
        .getByRole('navigation', { name: 'Previous and next lesson' })
        .boundingBox())!;
      const footerBox = (await page.locator('#lesson > footer').boundingBox())!;
      expect(notesBox.x).toBeGreaterThanOrEqual(articleBox.x);
      expect(notesBox.x + notesBox.width).toBeLessThanOrEqual(articleBox.x + articleBox.width + 1);
      expect(navBox.y).toBeGreaterThanOrEqual(articleBox.y + articleBox.height);
      expect(footerBox.y).toBeGreaterThanOrEqual(notesBox.y + notesBox.height);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      const next = page.getByRole('link', { name: /Next lesson/ });
      await expect(next).toHaveCount(1);
      if (path === 'start')
        await expect(page.getByRole('link', { name: /Start the maths/ })).toHaveCount(0);
    }
  });
}

test('a key too small for messages says what to do instead', async ({ page }) => {
  await page.goto('/lecture/messages');
  await page.getByLabel('Who is it for?').selectOption('lecture');
  await expect(page.getByRole('alert')).toContainText('RSA by hand');
  await expect(page.getByRole('alert')).not.toContainText('Number mode');
  await expect(page.getByRole('button', { name: 'Encrypt message' })).toBeDisabled();
});

test('the received message follows M until it is changed on purpose', async ({ page }) => {
  await page.goto('/lecture/signatures');
  await change(page);
  await page.getByLabel('Message M Bob signs').fill('99');
  await expect(page.getByLabel('Message Alice receives')).toHaveValue('99');
  await page.getByRole('button', { name: 'Calculate' }).click();
  await showAll(page);
  await expect(page.locator('p.ok')).toContainText('the signature fits this message');
  await change(page);
  await page.getByLabel('Message Alice receives').fill('89');
  await page.getByLabel('Message M Bob signs').fill('100');
  await expect(page.getByLabel('Message Alice receives')).toHaveValue('89');
});

test('CRT decryption names the right prime in each step', async ({ page }) => {
  await page.goto('/lecture/crt');
  await page.getByRole('tab', { name: 'Faster RSA decryption' }).click();
  await showAll(page);
  await expect(page.locator('ol.mr-steps')).toContainText('d mod (p − 1) = 23 mod 16');
  await expect(page.locator('ol.mr-steps')).toContainText('d mod (q − 1) = 23 mod 10');
});

test('the small-e attack accepts e = 7, and new guesses restart the steps', async ({ page }) => {
  await page.goto('/lecture/small-e');
  await showAll(page);
  await change(page);
  await page.getByLabel('Secret message M (the attacker does not know it)').fill('2');
  // typing alone must not restart the steps
  await expect(page.getByText('Step 4 of 4')).toBeVisible();
  await page.getByLabel('e (same for everyone)').fill('7');
  await page
    .getByLabel('The recipients’ moduli (pairwise relatively prime)')
    .fill('3, 5, 7, 11, 13, 17, 19');
  await page.getByRole('button', { name: 'Calculate' }).click();
  await showAll(page);
  await expect(page.locator('.result.bad')).toContainText('Recovered M = 2');
  await page.goto('/lecture/guessing');
  await showAll(page);
  await change(page);
  await page.getByLabel('Message A (say, YES = 12)').fill('5');
  await page.getByRole('button', { name: 'Calculate' }).click();
  await expect(page.getByText('Step 1 of 3')).toBeVisible();
});

test('double-clicking or changing tabs does not stop key generation', async ({ page }) => {
  await page.goto('/lecture/keys');
  await page.getByRole('button', { name: 'Make my key' }).dblclick();
  await page.getByRole('tab', { name: /Other people’s keys/ }).click();
  await page.getByRole('tab', { name: 'My keys' }).click();
  await expect(page.locator('ul.keylist').first().locator('li.keycard')).toHaveCount(1, {
    timeout: 60000,
  });
});

test('a large file envelope is kept out of the text boxes and still opens', async ({ page }) => {
  await page.goto('/lecture/messages');
  await page.getByRole('tab', { name: 'A file' }).click();
  await page.locator('#msg-file').setInputFiles({
    name: 'large.bin',
    mimeType: 'application/octet-stream',
    buffer: Buffer.alloc(600_000, 7),
  });
  await page.getByRole('button', { name: 'Encrypt file' }).click();
  await expect(page.getByText(/too long to show here/)).toBeVisible({ timeout: 30000 });
  await expect(page.locator('#envelope-out')).toHaveCount(0);
  await page.getByRole('button', { name: 'Try decrypting it →' }).click();
  await expect(page.locator('#envelope-in')).toHaveCount(0);
  await decrypt(page);
  await expect(page.getByText(/Decrypted the file/)).toContainText('600,000 bytes', {
    timeout: 30000,
  });
  await page.getByRole('button', { name: 'Remove it' }).click();
  await expect(page.locator('#envelope-in')).toHaveValue('');
});

test('long numbers and the QR scanner fit a narrow phone', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  const fits = () =>
    page.evaluate(
      () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
    );
  await page.goto('/lecture/keys?tab=people');
  await page.getByText('Scan or upload their QR code').click();
  await expect(page.getByRole('button', { name: 'Scan public-key QR' })).toBeVisible();
  expect(await fits()).toBe(true);
  await page.goto(`/lecture/power?a=${'9'.repeat(40)}&b=${'9'.repeat(27)}&n=${'8'.repeat(39)}1`);
  await showAll(page);
  expect(await fits()).toBe(true);
});

// checked against node's own crypto, standing in for another program
test('what the app encrypts opens with a private key outside the app', async ({ page }) => {
  await page.goto('/lecture/messages');
  await page.getByLabel('Message to encrypt').fill('readable elsewhere');
  await page.getByLabel(/RSA with OAEP padding/).check();
  await page.getByRole('button', { name: 'Encrypt message' }).click();
  const ciphertext = await page.locator('#envelope-out').inputValue();
  await expect(page.getByText('Open it with another tool')).toHaveCount(0);
  await page.goto('/lecture/keys');
  await page.getByText('Practice keys (not secret)').click();
  const alice = page.locator('li.keycard', { hasText: 'Alice' });
  await alice.getByText('Private key (secret)').click();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    alice.getByRole('button', { name: 'Download private key' }).click(),
  ]);
  const key = createPrivateKey(readFileSync(await download.path()));
  const opened = privateDecrypt(
    { key, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' },
    Buffer.from(ciphertext, 'base64'),
  );
  expect(opened.toString()).toBe('readable elsewhere');
});

// a long OAEP message: each block opens outside the app with the usual settings
test('OAEP blocks open outside the app, one block at a time', async ({ page }) => {
  const long = 'Each block is ordinary RSA-OAEP. '.repeat(10); // 330 bytes: 2 blocks
  await page.goto('/lecture/messages');
  await page.getByLabel('Message to encrypt').fill(long);
  await page.getByLabel(/RSA with OAEP padding/).check();
  await page.getByRole('button', { name: 'Encrypt message' }).click();
  const bytes = Buffer.from(await page.locator('#envelope-out').inputValue(), 'base64');
  expect(bytes).toHaveLength(512);
  await page.goto('/lecture/keys');
  await page.getByText('Practice keys (not secret)').click();
  const alice = page.locator('li.keycard', { hasText: 'Alice' });
  await alice.getByText('Private key (secret)').click();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    alice.getByRole('button', { name: 'Download private key' }).click(),
  ]);
  const key = createPrivateKey(readFileSync(await download.path()));
  const open = (block: Buffer) =>
    privateDecrypt(
      { key, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' },
      block,
    ).toString();
  expect(open(bytes.subarray(0, 256)) + open(bytes.subarray(256))).toBe(long);
});

test('a ciphertext from another tool is decrypted with an imported key', async ({ page }) => {
  const made = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const ciphertext = publicEncrypt(
    { key: made.publicKey, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' },
    Buffer.from('from outside'),
  ).toString('base64');
  await page.goto('/lecture/keys');
  await page.getByText('Import your own RSA key').click();
  await page
    .getByLabel('Your RSA private key')
    .fill(String(made.privateKey.export({ type: 'pkcs8', format: 'pem' })));
  await page.getByRole('button', { name: 'Import my key' }).click();
  await expect(page.locator('p.result')).toContainText('Imported your key pair');
  // move inside the app, so the key that lives only in this tab is kept
  await page.getByRole('link', { name: /Next lesson/ }).click();
  await page.getByRole('tab', { name: 'Receive' }).click();
  await page.getByLabel('Message you received').fill(ciphertext);
  const holder = page.getByLabel('Decrypt with the private key of');
  const imported = holder.locator('option', { hasNotText: /Alice|Bob|Lecture|Choose/i }).first();
  await decrypt(page, (await imported.getAttribute('value'))!);
  await expect(page.locator('.recovered')).toHaveText('from outside');
});

test('practice shows one question at a time and remembers answers', async ({ page }) => {
  await page.goto('/lecture/practice');
  await expect(page.locator('li.question:visible')).toHaveCount(1);
  await page.getByLabel('Your answer').first().fill('2');
  await page.getByRole('button', { name: 'Check', exact: true }).first().click();
  await page.getByRole('button', { name: 'Next question →' }).click();
  await expect(page.locator('li.question:visible h3')).toContainText('2.');
  await page.getByRole('button', { name: /^1 Greatest common divisor, correct/ }).click();
  await expect(page.locator('li.question:visible input')).toHaveValue('2');
});

const keyText = (name: string) =>
  JSON.stringify({ format: 'rsa-lab-public-v2', name, n: references.keys[1].n, e: '65537' });

test('a new person is added on the messages page without losing the message', async ({ page }) => {
  await page.goto('/lecture/messages');
  await page.getByLabel('Message to encrypt').fill('kept while adding');
  await page.getByLabel('Who is it for?').selectOption({ label: '+ Add a new person…' });
  // a private key is refused here, with the reason
  await page
    .getByLabel('Their RSA public key')
    .fill('-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----');
  await page.getByRole('button', { name: 'Add contact' }).click();
  await expect(page.getByRole('alert')).toContainText('Never share a private key');
  await page.getByLabel('Their RSA public key').fill(keyText('Sami'));
  await page.getByRole('button', { name: 'Add contact' }).click();
  await expect(page.getByLabel('Who is it for?')).toContainText('Sami');
  await expect(page.getByText('You have not checked that this key')).toBeVisible();
  await expect(page.getByLabel('Message to encrypt')).toHaveValue('kept while adding');
  await page.getByRole('button', { name: 'Encrypt message' }).click();
  await expect(page.locator('div.result').first()).toContainText('Send this whole text to Sami');
});

test('receiving starts by making your key, then signs with it', async ({ page }) => {
  await page.goto('/lecture/messages');
  await page.getByRole('tab', { name: 'Receive' }).click();
  await page.getByLabel('A name for your key').fill('Nour');
  await page.getByRole('button', { name: 'Make my key' }).click();
  await expect(page.getByText('Your key “Nour” is ready.')).toBeVisible({ timeout: 60000 });
  await expect(page.getByText(/lost when you reload/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Copy my public key' })).toBeVisible();
  // the new key is never picked as the receiver, but it does the signing
  await page.getByRole('tab', { name: 'Send' }).click();
  await expect(page.getByLabel('Who is it for?')).toHaveValue('demo-alice');
  await page.getByLabel('Encrypt and sign').check();
  const signAs = page.getByLabel('Sign with the private key of');
  await expect(signAs.locator('option:checked')).toContainText('Nour');
  await page.getByRole('button', { name: 'Sign and encrypt message' }).click();
  await page.getByRole('button', { name: 'Try decrypting it →' }).click();
  await decrypt(page);
  await verifyWith(page, await signAs.inputValue());
  await expect(page.locator('.sigline')).toContainText('your own key “Nour”');
});

test('saving a tiny practice key leaves messages ready to use', async ({ page }) => {
  await page.goto('/lecture/keys');
  await page.getByText('Make a tiny practice key by hand (p, q, e)').click();
  await page.getByRole('button', { name: 'Save as one of my keys' }).click();
  await page.getByRole('link', { name: /Next lesson/ }).click();
  await expect(page.getByLabel('Who is it for?')).toHaveValue('demo-alice');
  await expect(page.getByRole('button', { name: 'Encrypt message' })).toBeEnabled();
});

test('the old contacts address opens the keys of other people', async ({ page }) => {
  await page.goto('/lecture/contacts');
  await expect(page).toHaveURL(/\/lecture\/keys\?tab=people$/);
  await expect(page.getByRole('heading', { name: 'Add a person' })).toBeVisible();
  await page.getByLabel('Their RSA public key').fill(keyText('Rana'));
  await page.getByRole('button', { name: 'Add contact' }).click();
  await page.getByRole('link', { name: 'Lock a message for Rana' }).click();
  await expect(page.getByLabel('Who is it for?').locator('option:checked')).toContainText('Rana');
});

test('turning off key storage asks first, and an unsaved key warns before leaving', async ({
  page,
}) => {
  await page.goto('/lecture/keys');
  await page.getByLabel(/Keep my private keys on this device/).check();
  await page.getByRole('button', { name: 'Make my key' }).click();
  await expect(page.getByText('Your key “My key” is ready.')).toBeVisible({ timeout: 60_000 });
  const keep = page.getByLabel(/Keep it on this device/);
  const saved = () =>
    page.evaluate(() => (localStorage.getItem('rsa-lab.keyring') ?? '').includes('"private"'));
  page.once('dialog', (dialog) => dialog.dismiss());
  await keep.click();
  await expect(keep).toBeChecked();
  expect(await saved()).toBe(true);
  page.once('dialog', (dialog) => dialog.accept());
  await keep.click();
  await expect(keep).not.toBeChecked();
  expect(await saved()).toBe(false);
  const asked = page.waitForEvent('dialog');
  const leaving = page.reload();
  const dialog = await asked;
  expect(dialog.type()).toBe('beforeunload');
  await dialog.accept();
  await leaving;
});

test('a locked message goes to the share menu, where the browser has one', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'share', {
      configurable: true,
      value: async (data: { text: string }) => {
        const state = window as unknown as { shared?: string[] };
        (state.shared ??= []).push(data.text);
        if (state.shared.length === 2) throw new DOMException('closed', 'AbortError');
        if (state.shared.length === 3) throw new Error('broken');
      },
    });
  });
  await page.goto('/lecture/messages');
  await page.getByRole('button', { name: 'Encrypt message' }).click();
  const share = page.getByRole('button', { name: 'Share', exact: true });
  await share.click();
  const sent = await page.evaluate(() => (window as unknown as { shared: string[] }).shared[0]);
  expect(sent).toBe(await page.locator('#envelope-out').inputValue());
  // closing the menu says nothing, a real failure explains what to do
  await share.click();
  await expect(page.getByText('Sharing did not work')).toHaveCount(0);
  await share.click();
  await expect(page.getByText('Sharing did not work')).toBeVisible();
});

test('without a share menu there is no share button', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'share', { configurable: true, value: undefined });
  });
  await page.goto('/lecture/messages');
  await page.getByRole('button', { name: 'Encrypt message' }).click();
  await expect(page.getByRole('button', { name: 'Copy', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Share', exact: true })).toHaveCount(0);
});

// a stand-in camera that shows an empty picture and remembers whether it was switched off
async function fakeCamera(page: Page) {
  await page.evaluate(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const canvas = document.createElement('canvas');
      canvas.getContext('2d')!.fillRect(0, 0, 10, 10);
      const stream = canvas.captureStream(5);
      Object.assign(window, { cameraTrack: stream.getTracks()[0] });
      return stream;
    };
  });
}
const cameraState = (page: Page) =>
  page.evaluate(
    () => (window as unknown as { cameraTrack?: MediaStreamTrack }).cameraTrack?.readyState,
  );

test('the camera switches off when the scanner is hidden', async ({ page }) => {
  const scan = async () => {
    await page.getByRole('button', { name: 'Scan public-key QR' }).click();
    await expect.poll(() => cameraState(page)).toBe('live');
  };
  await page.goto('/lecture/keys?tab=people');
  await fakeCamera(page);
  const section = page.getByText('Scan or upload their QR code');
  await section.click();
  await scan();
  await section.click();
  await expect.poll(() => cameraState(page)).toBe('ended');

  await page.goto('/lecture/messages');
  await fakeCamera(page);
  await page.getByLabel('Who is it for?').selectOption({ label: '+ Add a new person…' });
  await section.click();
  await scan();
  await page.getByRole('tab', { name: 'Receive' }).click();
  await expect.poll(() => cameraState(page)).toBe('ended');
});

test('camera and picture problems are explained in plain words', async ({ page }) => {
  await page.goto('/lecture/keys?tab=people');
  await page.getByText('Scan or upload their QR code').click();
  await page.evaluate(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      throw new DOMException('Requested device not found', 'NotFoundError');
    };
  });
  await page.getByRole('button', { name: 'Scan public-key QR' }).click();
  await expect(page.getByRole('alert')).toContainText('No camera was found');
  await page.getByLabel('Or upload a QR image').setInputFiles({
    name: 'broken.png',
    mimeType: 'image/png',
    buffer: Buffer.from('not a picture'),
  });
  await expect(page.getByRole('alert')).toContainText('could not be read as a picture');
});
