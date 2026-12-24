// Signing requests to AWS, against AWS's own published examples, with the
// made-up credentials in them:
// https://github.com/awslabs/aws-c-auth/tree/main/tests/aws-signing-test-suite/v4
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { signedHeaders, signedPolicy, signedUpload } from '../src/adapters/aws-signature.js'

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

// S3's own published examples, with the made-up credentials in them.
const s3 = { id: 'AKIAIOSFODNN7EXAMPLE', secret: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY' }

test('AWS\'s example of reading an object from S3, with the hash of nothing', () => {
  // https://docs.aws.amazon.com/AmazonS3/latest/developerguide/sig-v4-header-based-auth.html
  const headers = signedHeaders(
    { method: 'GET', host: 'examplebucket.s3.amazonaws.com', path: '/test.txt', headers: { range: 'bytes=0-9', 'x-amz-content-sha256': 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855' }, body: '' },
    s3, { region: 'us-east-1', service: 's3', at: new Date('2013-05-24T00:00:00Z') },
  )
  assert.equal(headers.authorization, 'AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41')
})

test('AWS\'s example of a policy for a browser to upload to S3', () => {
  // https://docs.aws.amazon.com/AmazonS3/latest/developerguide/sigv4-post-example.html
  const policy = 'eyAiZXhwaXJhdGlvbiI6ICIyMDE1LTEyLTMwVDEyOjAwOjAwLjAwMFoiLA0KICAiY29uZGl0aW9ucyI6IFsNCiAgICB7ImJ1Y2tldCI6ICJzaWd2NGV4YW1wbGVidWNrZXQifSwNCiAgICBbInN0YXJ0cy13aXRoIiwgIiRrZXkiLCAidXNlci91c2VyMS8iXSwNCiAgICB7ImFjbCI6ICJwdWJsaWMtcmVhZCJ9LA0KICAgIHsic3VjY2Vzc19hY3Rpb25fcmVkaXJlY3QiOiAiaHR0cDovL3NpZ3Y0ZXhhbXBsZWJ1Y2tldC5zMy5hbWF6b25hd3MuY29tL3N1Y2Nlc3NmdWxfdXBsb2FkLmh0bWwifSwNCiAgICBbInN0YXJ0cy13aXRoIiwgIiRDb250ZW50LVR5cGUiLCAiaW1hZ2UvIl0sDQogICAgeyJ4LWFtei1tZXRhLXV1aWQiOiAiMTQzNjUxMjM2NTEyNzQifSwNCiAgICB7IngtYW16LXNlcnZlci1zaWRlLWVuY3J5cHRpb24iOiAiQUVTMjU2In0sDQogICAgWyJzdGFydHMtd2l0aCIsICIkeC1hbXotbWV0YS10YWciLCAiIl0sDQoNCiAgICB7IngtYW16LWNyZWRlbnRpYWwiOiAiQUtJQUlPU0ZPRE5ON0VYQU1QTEUvMjAxNTEyMjkvdXMtZWFzdC0xL3MzL2F3czRfcmVxdWVzdCJ9LA0KICAgIHsieC1hbXotYWxnb3JpdGhtIjogIkFXUzQtSE1BQy1TSEEyNTYifSwNCiAgICB7IngtYW16LWRhdGUiOiAiMjAxNTEyMjlUMDAwMDAwWiIgfQ0KICBdDQp9'
  assert.equal(signedPolicy(policy, s3.secret, { region: 'us-east-1', at: new Date('2015-12-29T00:00:00Z') }), '8afdbf4008c03f22c2cd3cdb72e4afbb1f6a588f3255ac628749a66d7f09699e')
})

test('an upload\'s policy allows one key, one type, a size and a time, and names every field it\'s sent with', () => {
  const at = new Date('2026-12-24T10:00:00Z')
  const asked = { bucket: 'examplebucket', key: 'images/one', type: 'image/png', most: 1000, until: new Date('2026-12-24T10:05:00Z') }
  const { policy, 'x-amz-signature': signature, ...fields } = signedUpload(asked, { ...s3, token: 'example-token' }, { region: 'eu-west-2', at })
  assert.deepEqual(fields, {
    key: 'images/one', 'Content-Type': 'image/png', 'x-amz-algorithm': 'AWS4-HMAC-SHA256',
    'x-amz-credential': 'AKIAIOSFODNN7EXAMPLE/20261224/eu-west-2/s3/aws4_request', 'x-amz-date': '20261224T100000Z', 'x-amz-security-token': 'example-token',
  })
  assert.deepEqual(JSON.parse(Buffer.from(policy, 'base64').toString('utf8')), {
    expiration: '2026-12-24T10:05:00.000Z',
    conditions: [{ bucket: 'examplebucket' }, ...Object.entries(fields).map(([name, value]) => ({ [name]: value })), ['content-length-range', 1, 1000]],
  })
  assert.equal(signature, signedPolicy(policy, s3.secret, { region: 'eu-west-2', at }))
})
