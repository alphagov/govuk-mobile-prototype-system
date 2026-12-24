// The settings for images in the chat: a bucket's name goes into the Build
// page's policy, and the address tests use must never be anywhere but here.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { imageBucket } from '../src/adapters/image-bucket.js'

const credentials = async () => ({ id: 'made-up', secret: 'made-up', token: 'made-up' })

test('the bucket\'s address is its own, exactly, in London, and its name can be nothing but a name', () => {
  assert.equal(imageBucket({ bucket: 'an-example-bucket', credentials }).address, 'https://an-example-bucket.s3.eu-west-2.amazonaws.com')
  for (const bucket of ['', 'ab', '*', 'a.b.c', 'an example', 'example; script-src *', 'EXAMPLE', '-example', 'a'.repeat(64), 'evil.example/']) {
    assert.throws(() => imageBucket({ bucket, credentials }), /IMAGE_BUCKET must be a bucket's name/, bucket)
  }
})
