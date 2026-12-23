// Signing requests to AWS, against AWS's own published examples, with the
// made-up credentials in them:
// https://github.com/awslabs/aws-c-auth/tree/main/tests/aws-signing-test-suite/v4
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { signedHeaders } from '../src/adapters/aws-signature.js'

const credentials = { id: 'AKIDEXAMPLE', secret: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY' }
const context = { region: 'us-east-1', service: 'service', at: new Date('2015-08-30T12:36:00Z') }
const request = (more = {}) => ({ method: 'POST', host: 'example.amazonaws.com', path: '/', headers: {}, body: '', ...more })
const TOKEN = 'AQoDYXdzEPT//////////wEXAMPLEtc764bNrC9SAPBSM22wDOk4x4HIZ8j4FZTwdQWLWsKWHGBuFqwAeMicRXmxfpSPfIeoIYRqTflfKD8YUuwthAx7mSEI/qkPpKPi/kMcGdQrmGdeehM4IC1NtBmUpp2wUE8phUZampKsburEDy0KPkyQDYwT7WZ0wq5VSXDvp75YU9HFvlRd8Tx6q6fE8YQcHNVXAkiY9q6d+xo0rKwT38xVqr7ZD0u0iPPkUL64lIZbqBAz+scqKmlzm8FDrypNC9Yjc8fPOLn9FX9KSYvKTr4rvx3iSIlTJabIQwj2ICCR/oLxBA=='

const form = {
  headers: { 'content-type': 'application/x-www-form-urlencoded', 'content-length': '13', 'x-amz-content-sha256': '9095672bbd1f56dfc5b65f3e153adc8731a4a654192329106275f4c7b24d0b6e' },
  body: 'Param1=value1',
}
for (const [name, asked, token, names, signature] of [
  ['get-vanilla', { method: 'GET' }, undefined, 'host;x-amz-date', '5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31'],
  ['post-vanilla', {}, undefined, 'host;x-amz-date', '5da7c1a2acd57cee7505fc6676e4e544621c30862966e37dddb68e92efbe5d6b'],
  ['post-x-www-form-urlencoded, with a body and more headers', form, undefined, 'content-length;content-type;host;x-amz-content-sha256;x-amz-date', 'd3875051da38690788ef43de4db0d8f280229d82040bfac253562e56c3f20e0b'],
  ['post-sts-header-before, with a token, as a role\'s credentials have', {}, TOKEN, 'host;x-amz-date;x-amz-security-token', '85d96828115b5dc0cfc3bd16ad9e210dd772bbebba041836c64533a82be05ead'],
]) {
  test(`AWS's example ${name}`, () => {
    const headers = signedHeaders(request(asked), { ...credentials, token }, context)
    assert.equal(headers.authorization, `AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/service/aws4_request, SignedHeaders=${names}, Signature=${signature}`)
    assert.equal(headers['x-amz-date'], '20150830T123600Z')
    assert.equal(headers['x-amz-security-token'], token)
  })
}

test('it won\'t sign a path that needs escaping, as it doesn\'t', () => {
  for (const path of ['/a b', '/a:0', '/a?b=c', '/%41', '']) assert.throws(() => signedHeaders(request({ path }), credentials, context), /needs escaping/)
})
