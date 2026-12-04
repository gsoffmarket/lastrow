import { expect, test } from 'vitest'
import { signerOf } from '../src/wallet.ts'
import { createWallet } from './wallet.ts'

test('recovers the address of a signature made by other software', () => {
  // The example in the documentation of web3.js.
  const signature =
    '0xb91467e570a6466aa9e9876cbcd013baba02900b8979d43fe208a4a4f339f5fd6007e74cd82e037b800186422fc2da167c747ef045e5d18a5f5d4300f8e1a0291c'
  expect(signerOf('Some data', signature)).toBe('0x2c7536e3605d9c16a7a3d7b1898e529396a65c23')
})

test('rejects a changed message and a signature that is not one', () => {
  const wallet = createWallet()
  const signature = wallet.sign('hello')
  expect(signerOf('hello', signature)).toBe(wallet.address)
  expect(signerOf('hello!', signature)).not.toBe(wallet.address)
  for (const broken of ['0x', '0x1234', `0x${'00'.repeat(65)}`, `0x${'ff'.repeat(65)}`]) {
    expect(signerOf('hello', broken)).toBeNull()
  }
})
