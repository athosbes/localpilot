import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { isSensitiveField } from '../src/shared/sensitive.js';

test('a password input is sensitive on its type alone', () => {
  assert.equal(isSensitiveField({ type: 'password' }), true);
  assert.equal(isSensitiveField({ type: 'PASSWORD' }), true);
});

test('autofill hints that name a credential are sensitive', () => {
  assert.equal(isSensitiveField({ type: 'text', autocomplete: 'current-password' }), true);
  assert.equal(isSensitiveField({ type: 'text', autocomplete: 'one-time-code' }), true);
  assert.equal(isSensitiveField({ type: 'text', autocomplete: 'section-pay cc-number' }), true);
  assert.equal(isSensitiveField({ type: 'text', autocomplete: 'email' }), false);
});

test('the wording of the field is evidence, accents included', () => {
  assert.equal(isSensitiveField({ type: 'text', label: 'Senha' }), true);
  assert.equal(isSensitiveField({ type: 'text', label: 'Confirmar nova senha' }), true);
  assert.equal(isSensitiveField({ type: 'text', label: 'Código de Segurança' }), true);
  assert.equal(isSensitiveField({ type: 'text', placeholder: 'Sua API key' }), true);
  assert.equal(isSensitiveField({ type: 'text', name: 'access_token' }), true);
  assert.equal(isSensitiveField({ type: 'text', id: 'form:cvv' }), true);
});

test('a legacy field named j_idt42 is caught through its label', () => {
  assert.equal(
    isSensitiveField({ type: 'text', name: 'form:j_idt42', id: 'form:j_idt42', label: 'Senha de acesso' }),
    true
  );
});

test('short ambiguous words only count as whole words', () => {
  assert.equal(isSensitiveField({ type: 'text', name: 'pin' }), true);
  assert.equal(isSensitiveField({ type: 'text', name: 'user_pwd' }), true);
  assert.equal(isSensitiveField({ type: 'text', name: 'otp_code' }), true);
  // "shipping" and PrimeFaces' own token classes must not disable recording
  assert.equal(isSensitiveField({ type: 'text', name: 'shipping_address' }), false);
  assert.equal(isSensitiveField({ type: 'text', name: 'tokenizer_input' }), false);
});

test('ordinary fields stay recordable', () => {
  assert.equal(isSensitiveField({ type: 'text', name: 'cliente', label: 'Nome do cliente' }), false);
  assert.equal(isSensitiveField({ type: 'email', name: 'email', label: 'E-mail' }), false);
  assert.equal(isSensitiveField({ type: 'text', name: 'centro_custo', label: 'Centro de custo' }), false);
  assert.equal(isSensitiveField({}), false);
});
