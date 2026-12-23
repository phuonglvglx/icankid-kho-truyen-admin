import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, describe, it } from 'node:test'
import { contentTypeOf, listPdfjsAssets, PDFJS_ASSET_DIRS, resolvePdfjsAsset } from './pdfjsAssetsPlugin.ts'

let root: string
before(() => {
  root = mkdtempSync(join(tmpdir(), 'pdfjs-assets-'))
  for (const dir of PDFJS_ASSET_DIRS) mkdirSync(join(root, dir))
  writeFileSync(join(root, 'standard_fonts', 'LiberationSans-Regular.ttf'), 'ttf')
  writeFileSync(join(root, 'standard_fonts', 'LICENSE_FOXIT'), 'license')
  writeFileSync(join(root, 'wasm', 'openjpeg.wasm'), 'wasm')
  writeFileSync(join(root, 'cmaps', 'Adobe-Japan1-UCS2.bcmap'), 'cmap')
  writeFileSync(join(root, 'secret.txt'), 'không được phục vụ')
})
after(() => rmSync(root, { recursive: true, force: true }))

describe('plugin phục vụ tài nguyên PDF.js', () => {
  it('liệt kê tệp tài nguyên, bỏ tệp LICENSE', () => {
    assert.deepEqual(listPdfjsAssets(root), ['cmaps/Adobe-Japan1-UCS2.bcmap', 'standard_fonts/LiberationSans-Regular.ttf', 'wasm/openjpeg.wasm'])
  })
  it('phân giải tệp hợp lệ trong danh sách trắng', () => {
    assert.equal(resolvePdfjsAsset(root, '/wasm/openjpeg.wasm'), join(root, 'wasm', 'openjpeg.wasm'))
    assert.equal(resolvePdfjsAsset(root, '/cmaps/Adobe-Japan1-UCS2.bcmap?v=1'), join(root, 'cmaps', 'Adobe-Japan1-UCS2.bcmap'))
  })
  it('từ chối thoát thư mục, thư mục lạ, tệp LICENSE, tệp không tồn tại', () => {
    for (const bad of ['/../secret.txt', '/wasm/../secret.txt', '/%2e%2e/secret.txt', '/wasm/%2e%2e/%2e%2e/secret.txt', '/secret.txt', '/src/main.tsx', '/standard_fonts/LICENSE_FOXIT', '/wasm/none.wasm', '/wasm/', '/wasm', '/wasm\\..\\secret.txt', '/wasm/openjpeg.wasm/extra']) {
      assert.equal(resolvePdfjsAsset(root, bad), null, bad)
    }
  })
  it('kiểu nội dung đúng cho wasm, js, ttf; còn lại nhị phân', () => {
    assert.equal(contentTypeOf('a.wasm'), 'application/wasm')
    assert.equal(contentTypeOf('a.js'), 'text/javascript')
    assert.equal(contentTypeOf('a.ttf'), 'font/ttf')
    assert.equal(contentTypeOf('a.bcmap'), 'application/octet-stream')
  })
})
