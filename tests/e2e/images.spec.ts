import sharp from 'sharp'
import { test, expect, _electron as electron } from '@playwright/test'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')

test('inserts an image at the edit-mode caret before the remaining text', async () => {
  const temporary = await mkdtemp(path.join(tmpdir(), 'astro-image-e2e-'))
  const blog = path.join(temporary, '中文 图片博客')
  await mkdir(path.join(blog, 'src/contents/post'), { recursive: true })
  await mkdir(path.join(blog, 'src/contents/ai-daily'), { recursive: true })
  await writeFile(path.join(blog, 'package.json'), JSON.stringify({ dependencies: { astro: '^5.3.0' } }))
  await writeFile(path.join(blog, 'src/contents/ai-daily/日报.md'), '---\ntitle: 日报\npublished: 2026-01-01\n---\n日报\n')
  const article = path.join(blog, 'src/contents/post/架构图.md')
  const original = '---\ntitle: 架构图\npublished: 2026-01-01\n---\n前置段落\n\n图片应插在这里\n\n末尾标记\n'
  await writeFile(article, original)
  const image = path.join(temporary, 'shot.png')
  await writeFile(image, png)
  const env: Record<string, string> = { ...Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined)), ASTRO_DESKTOP_USER_DATA: path.join(temporary, 'profile') }
  delete env.ELECTRON_RUN_AS_NODE
  delete env.ELECTRON_RENDERER_URL
  const app = await electron.launch({ args: [path.resolve('.')], env })
  try {
    const page = await app.firstWindow()
    const pageErrors: string[] = []
    page.on('pageerror', error => pageErrors.push(error.message))
    await app.evaluate(({ dialog }, paths) => {
      let opened = false
      ;(globalThis as { __imageDialogCalls?: number }).__imageDialogCalls = 0
      dialog.showOpenDialog = async () => {
        const bucket = globalThis as { __imageDialogCalls?: number }
        bucket.__imageDialogCalls = (bucket.__imageDialogCalls ?? 0) + 1
        const next = opened ? paths.image : paths.blog
        opened = true
        return { canceled: false, filePaths: [next] }
      }
    }, { blog, image })
    await page.getByRole('button', { name: '选择博客目录', exact: true }).click()
    await page.getByRole('button', { name: '查看文章：架构图', exact: true }).click()
    await expect(page.getByRole('region', { name: '文章编辑工作区' })).toBeVisible()
    await page.getByRole('textbox', { name: '文章正文' }).getByText('图片应插在这里', { exact: true }).click()
    await page.keyboard.press('End')
    await expect(page.getByRole('button', { name: '插入图片', exact: true })).toBeEnabled()
    await page.getByRole('button', { name: '插入图片', exact: true }).click()
    await expect.poll(() => app.evaluate(() => (globalThis as { __imageDialogCalls?: number }).__imageDialogCalls ?? 0)).toBe(2)
    const stored = path.join(blog, 'src/contents/post/架构图/shot.webp')
    await expect.poll(() => readFile(stored).then(() => true, () => false)).toBe(true)
    await expect(page.locator('.mu-inline-image')).toBeVisible()
    await expect.poll(() => page.locator('.mu-inline-image img').evaluate(image => (image as HTMLImageElement).naturalWidth)).toBeGreaterThan(0)
    expect((await sharp(await readFile(stored)).metadata()).format).toBe('webp')
    // Muya 没有内置预览窗格，直接保存验证
    await page.getByRole('button', { name: '保存', exact: true }).evaluate(button => (button as HTMLButtonElement).click())
    await expect(page.locator('.editor-save-state')).toHaveText('已保存')
    const source = await readFile(article, 'utf8')
    expect(source.indexOf('---')).toBeLessThan(source.indexOf('shot.webp'))
    expect(source).toContain('./%E6%9E%B6%E6%9E%84%E5%9B%BE/shot.webp')
    expect(source.match(/shot\.webp/g)).toHaveLength(1)
    expect(source).toContain('前置段落')
    expect(source.indexOf('shot.webp')).toBeLessThan(source.indexOf('末尾标记'))
    await page.getByRole('button', { name: '返回列表', exact: true }).click()
    await page.locator('a[href="#/library/daily"]').click()
    await page.getByRole('button', { name: '查看文章：日报', exact: true }).click()
    await expect(page.getByRole('button', { name: '插入图片', exact: true })).toBeDisabled()
    await page.getByRole('button', { name: '返回列表', exact: true }).click()
    expect(pageErrors).toEqual([])
  } finally {
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach(window => window.destroy())).catch(() => undefined)
    await app.close()
    const target = path.resolve(temporary)
    if (target.startsWith(path.resolve(tmpdir()) + path.sep) && path.basename(target).startsWith('astro-image-e2e-')) await rm(target, { recursive: true, force: true, maxRetries: 8, retryDelay: 50 })
  }
})

test('renders an https image inside the editor', async () => {
  const webp = await sharp(png).webp().toBuffer()
  const temporary = await mkdtemp(path.join(tmpdir(), 'astro-image-e2e-'))
  const blog = path.join(temporary, '中文 图片博客')
  await mkdir(path.join(blog, 'src/contents/post'), { recursive: true })
  await mkdir(path.join(blog, 'src/contents/ai-daily'), { recursive: true })
  await writeFile(path.join(blog, 'package.json'), JSON.stringify({ dependencies: { astro: '^5.3.0' } }))
  await writeFile(path.join(blog, 'src/contents/post/远程图片.md'), '---\ntitle: 远程图片\npublished: 2026-01-01\n---\n![图片](https://images.example.test/photo.webp)\n')
  const env: Record<string, string> = { ...Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined)), ASTRO_DESKTOP_USER_DATA: path.join(temporary, 'profile') }
  delete env.ELECTRON_RUN_AS_NODE
  delete env.ELECTRON_RENDERER_URL
  const app = await electron.launch({ args: [path.resolve('.')], env })
  try {
    const page = await app.firstWindow()
    await page.route('https://images.example.test/**', route => route.fulfill({ status: 200, contentType: 'image/webp', body: webp }))
    await app.evaluate(({ dialog }, directory) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [directory] }) }, blog)
    await page.getByRole('button', { name: '选择博客目录', exact: true }).click()
    await page.getByRole('button', { name: '查看文章：远程图片', exact: true }).click()
    await expect.poll(async () => {
      const image = page.locator('.mu-inline-image img')
      if (await image.count() === 0) return 0
      return image.evaluate(element => (element as HTMLImageElement).naturalWidth)
    }).toBeGreaterThan(0)
    await expect(page.getByText('Load image failed')).toHaveCount(0)
    expect(await readFile(path.join(blog, 'src/contents/post/远程图片.md'), 'utf8')).toContain('https://images.example.test/photo.webp')
  } finally {
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach(window => window.destroy())).catch(() => undefined)
    await app.close()
    const target = path.resolve(temporary)
    if (target.startsWith(path.resolve(tmpdir()) + path.sep) && path.basename(target).startsWith('astro-image-e2e-')) await rm(target, { recursive: true, force: true, maxRetries: 8, retryDelay: 50 })
  }
})
