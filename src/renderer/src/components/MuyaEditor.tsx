import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react'
import { Muya, ParagraphQuickInsertMenu, en, zh } from '@muyajs/core'
import '@muyajs/core/lib/core.css'

// 注册 Marktext 同款 "/" 快捷插入菜单（WYSIWYG 模式）。
// Muya 的 plugins 是类级静态数组，全局只需注册一次。
Muya.use(ParagraphQuickInsertMenu)

// Muya's translation lookup falls back to `resources.en` when a locale key is
// missing. Its constructor only registers the selected locale, so register en
// first and then restore zh to keep the fallback available for image labels.
const editorLocale = { ...zh, resource: { ...en.resource, ...zh.resource } }

// Muya's Markdown parser expects LF; leave the original source in ArticleEditor.
const editorMarkdown = (source: string) => source.replace(/\r\n|\r/g, '\n')

/** 快捷键到块类型的映射（与菜单项的 shortKeyMap 一致，仅含主修饰键） */
const SHORTCUT_LABELS: Record<string, string> = {
  '0': 'paragraph',
  '1': 'atx-heading 1',
  '2': 'atx-heading 2',
  '3': 'atx-heading 3',
  '4': 'atx-heading 4',
  '5': 'atx-heading 5',
  '6': 'atx-heading 6',
}

export interface MuyaEditorHandle {
  undo(): void
  redo(): void
  insert(markdown: string): boolean
  captureSelection(): void
  setImagePreview(destination: string, dataUrl: string): void
  /** Load Markdown without notifying. Returns the Markdown Muya actually stores. */
  replace(source: string): string
  getMarkdown(): string
  focus(): void
}

interface Props {
  initialBody: string
  htmlEnabled: boolean
  disabled: boolean
  onChange(body: string): void
  onSave(): void
  onImages(files: File[]): void
  onMarkdownPaste(text: string): boolean
}

export const MuyaEditor = forwardRef<MuyaEditorHandle, Props>(function MuyaEditor(props, ref) {
  const hostRef = useRef<HTMLDivElement>(null)
  const muyaRef = useRef<Muya | null>(null)
  const selectionRef = useRef<{ block: { text: string; update(): void; setCursor(start: number, end: number, update?: boolean): void }; start: number; end: number } | null>(null)

  const initialBodyRef = useRef(props.initialBody)
  const htmlEnabledRef = useRef(props.htmlEnabled)
  const disabledRef = useRef(props.disabled)
  const onChangeRef = useRef(props.onChange)
  const onSaveRef = useRef(props.onSave)
  const onImagesRef = useRef(props.onImages)
  const onMarkdownPasteRef = useRef(props.onMarkdownPaste)
  const suppressingRef = useRef(false)
  const suppressToken = useRef(0)

  useEffect(() => { onChangeRef.current = props.onChange }, [props.onChange])
  useEffect(() => { onSaveRef.current = props.onSave }, [props.onSave])
  useEffect(() => { onImagesRef.current = props.onImages }, [props.onImages])
  useEffect(() => { onMarkdownPasteRef.current = props.onMarkdownPaste }, [props.onMarkdownPaste])
  useEffect(() => { disabledRef.current = props.disabled }, [props.disabled])

  useImperativeHandle(ref, () => ({
    undo: () => { muyaRef.current?.focus(); muyaRef.current?.undo(); muyaRef.current?.focus() },
    redo: () => { muyaRef.current?.focus(); muyaRef.current?.redo(); muyaRef.current?.focus() },
    captureSelection: () => {
      const selection = muyaRef.current?.editor.selection.getSelection()
      const block = selection?.anchorBlock
      const cursor = block?.getCursor()
      selectionRef.current = block && cursor && selection.isSelectionInSameBlock && block.blockName !== 'codeblock.content'
        ? { block: block as unknown as NonNullable<typeof selectionRef.current>['block'], start: cursor.start.offset, end: cursor.end.offset }
        : null
    },
    insert: (markdown: string) => {
      const instance = muyaRef.current
      if (!instance) return false
      const insertion = editorMarkdown(markdown).trim()
      if (!insertion) return false
      suppressingRef.current = true
      const selection = instance.editor.selection.getSelection()
      const block = selection?.anchorBlock
      const cursor = block?.getCursor()
      const saved = selectionRef.current
      const target = saved ?? (block && cursor && selection?.isSelectionInSameBlock && block.blockName !== 'codeblock.content'
        ? { block: block as unknown as NonNullable<typeof selectionRef.current>['block'], start: cursor.start.offset, end: cursor.end.offset }
        : null)
      if (target) {
        const start = target.start
        const end = target.end
        target.block.text = `${target.block.text.slice(0, start)}${insertion}${target.block.text.slice(end)}`
        target.block.update()
        const next = start + insertion.length
        target.block.setCursor(next, next, true)
        selectionRef.current = null
      } else {
        const current = instance.getMarkdown().replace(/\s+$/, '')
        instance.setContent(`${current}${current ? '\n\n' : ''}${insertion}\n`)
      }
      suppressingRef.current = false
      onChangeRef.current(instance.getMarkdown())
      instance.focus()
      return true
    },
    setImagePreview: (destination: string, dataUrl: string) => {
      const instance = muyaRef.current
      const renderer = instance?.editor.inlineRenderer.renderer as unknown as {
        urlMap: Map<string, string>
        loadImageAsync: (info: { isUnknownType: boolean; src: string }, attrs: Record<string, string>, className?: string, imageClass?: string) => unknown
        __localImageLoaderPatched?: boolean
      } | undefined
      if (!renderer) return
      renderer.urlMap.set(destination, dataUrl)
      let resolved = destination
      try { resolved = new URL(destination, window.location.href).href } catch { /* Keep the original key only. */ }
      renderer.urlMap.set(resolved, dataUrl)
      if (!renderer.__localImageLoaderPatched) {
        const loadImageAsync = renderer.loadImageAsync.bind(renderer)
        renderer.loadImageAsync = (info, attrs, className, imageClass) => {
          const source = renderer.urlMap.get(info.src) ?? renderer.urlMap.get(resolved)
          return loadImageAsync(source ? { ...info, src: source } : info, attrs, className, imageClass)
        }
        renderer.__localImageLoaderPatched = true
      }
      if (instance) {
        suppressingRef.current = true
        instance.setContent(instance.getMarkdown())
        suppressingRef.current = false
        onChangeRef.current(instance.getMarkdown())
      }
    },
    replace: (source: string) => {
      const instance = muyaRef.current
      const normalized = editorMarkdown(source)
      if (!instance) return normalized
      if (instance.getMarkdown() === normalized) return instance.getMarkdown()
      initialBodyRef.current = source
      const token = ++suppressToken.current
      suppressingRef.current = true
      instance.setContent(normalized)
      const actual = instance.getMarkdown()
      // setContent can cause a follow-up input event on a later frame. Ignore that echo.
      requestAnimationFrame(() => requestAnimationFrame(() => { if (suppressToken.current === token) suppressingRef.current = false }))
      return actual
    },
    getMarkdown: () => muyaRef.current?.getMarkdown() ?? editorMarkdown(initialBodyRef.current),
    focus: () => { muyaRef.current?.focus() },
  }))

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    // Muya replaces its input element, then removes the replacement on destroy.
    // Keep React's host stable across StrictMode setup/cleanup and article changes.
    const mount = document.createElement('div')
    mount.setAttribute('role', 'textbox')
    mount.setAttribute('aria-label', '文章正文')
    mount.setAttribute('aria-multiline', 'true')
    host.appendChild(mount)
    const muya = new Muya(mount, {
      markdown: editorMarkdown(initialBodyRef.current),
      disableHtml: !htmlEnabledRef.current,
      frontMatter: false,
      spellcheckEnabled: false,
      focusMode: false,
      codeBlockLineNumbers: true,
      autoPairBracket: true,
      autoPairMarkdownSyntax: true,
      autoPairQuote: true,
      locale: editorLocale,
    })
    muya.locale(en)
    muya.locale(editorLocale)
    muya.init()
    muya.on('json-change', ({ source }) => {
      if (suppressingRef.current) return
      if (source === 'user') onChangeRef.current(muya.getMarkdown())
    })
    muyaRef.current = muya
    return () => { muya.destroy(); muyaRef.current = null }
  }, [])

  useEffect(() => {
    const instance = muyaRef.current
    if (!instance || htmlEnabledRef.current === props.htmlEnabled) return
    htmlEnabledRef.current = props.htmlEnabled
    ;(instance as unknown as { options: { disableHtml: boolean } }).options.disableHtml = !props.htmlEnabled
    const token = ++suppressToken.current
    suppressingRef.current = true
    instance.setContent(instance.getMarkdown())
    requestAnimationFrame(() => requestAnimationFrame(() => { if (suppressToken.current === token) suppressingRef.current = false }))
  }, [props.htmlEnabled])

  useEffect(() => {
    if (muyaRef.current && props.initialBody !== initialBodyRef.current) {
      initialBodyRef.current = props.initialBody
      suppressingRef.current = true
      muyaRef.current.setContent(editorMarkdown(props.initialBody))
      suppressingRef.current = false
    }
  }, [props.initialBody])

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    const handlePaste = (event: ClipboardEvent) => {
      if (disabledRef.current) return
      const files = event.clipboardData?.files
      if (files && files.length > 0) {
        const imageFiles = [...files].filter(file => file.type.startsWith('image/'))
        if (imageFiles.length > 0) {
          event.preventDefault()
          event.stopImmediatePropagation()
          onImagesRef.current(imageFiles)
          return
        }
      }
      const text = event.clipboardData?.getData('text/plain') ?? ''
      if (text && onMarkdownPasteRef.current(text)) {
        event.preventDefault()
        event.stopImmediatePropagation()
      }
    }
    host.addEventListener('paste', handlePaste, true)
    return () => host.removeEventListener('paste', handlePaste, true)
  }, [])

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    const handleDrop = (event: DragEvent) => {
      if (disabledRef.current) return
      const files = event.dataTransfer?.files
      if (!files || files.length === 0) return
      const imageFiles = [...files].filter(file => file.type.startsWith('image/'))
      if (imageFiles.length > 0) {
        event.preventDefault()
        event.stopPropagation()
        onImagesRef.current(imageFiles)
      }
    }
    host.addEventListener('drop', handleDrop)
    return () => host.removeEventListener('drop', handleDrop)
  }, [])

  // Ctrl+S 保存 + Ctrl/Cmd+0~6 快捷块转换
  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    const handleKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        event.preventDefault()
        event.stopPropagation()
        if (!disabledRef.current) onSaveRef.current()
        return
      }
      // 快捷块转换：Ctrl/Cmd + 0~6
      handleBlockShortcut(event)
    }
    host.addEventListener('keydown', handleKeyDown, true)
    return () => host.removeEventListener('keydown', handleKeyDown, true)
  }, [])

  /**
   * 将当前块按快捷键转换为目标类型（支持段落和标题互相转换）。
   * 通过 Muya 内部的区块注册表 R（scrollPage.constructor）创建新区块，
   * 并用 replaceWith 替换当前块。
   */
  function handleBlockShortcut(event: KeyboardEvent) {
    if (!event.ctrlKey && !event.metaKey) return
    if (event.shiftKey || event.altKey) return

    const label = SHORTCUT_LABELS[event.key]
    if (!label) return

    const muya = muyaRef.current
    if (!muya || disabledRef.current) return

    // 获取当前选区，确认光标在块内
    const selection = (muya.editor as unknown as {
      selection: { getSelection: () => { anchorBlock: any; isSelectionInSameBlock: boolean } }
    }).selection.getSelection()

    const anchorBlock = selection?.anchorBlock
    if (!anchorBlock || !selection.isSelectionInSameBlock) return

    // 内容块的父块才是可替换的块（paragraph / atx-heading）
    const parentBlock = anchorBlock.parent
    if (!parentBlock) return
    const blockName = parentBlock.blockName

    // 仅处理段落和标题块
    if (blockName !== 'paragraph' && blockName !== 'atx-heading') return

    // 获取当前块中的文本内容
    const currentText = anchorBlock.text || ''

    // 标题块：从文本中提取去掉 # 前缀后的实际文字
    const isHeading = blockName === 'atx-heading'
    const headingText = isHeading ? currentText.replace(/^#+\s*/, '') : currentText

    // 如果目标类型与当前类型相同，不做任何事
    if (label === 'paragraph' && blockName === 'paragraph') return
    if (label.startsWith('atx-heading') && isHeading) {
      const targetLevel = Number(label.split(' ')[1])
      if (parentBlock.meta?.level === targetLevel) return
    }

    event.preventDefault()
    event.stopPropagation()

    // 通过 scrollPage 构造函数访问区块注册表 R
    const scrollPage = muya.editor.scrollPage
    if (!scrollPage) return
    const ScrollPageClass = scrollPage.constructor as unknown as {
      loadBlock: (name: string) => {
        create: (muya: any, state: any) => any
      }
    }

    let newBlock: any = null

    if (label === 'paragraph') {
      // 标题 → 段落（保留文字，去掉 # 前缀）
      const BlockClass = ScrollPageClass.loadBlock('paragraph')
      newBlock = BlockClass.create(muya, { name: 'paragraph', text: headingText })
    } else if (label.startsWith('atx-heading')) {
      const level = Number(label.split(' ')[1])
      const BlockClass = ScrollPageClass.loadBlock('atx-heading')
      // 段落 → 标题 或 标题 → 标题：保留原有文字（去掉旧 # 前缀）
      newBlock = BlockClass.create(muya, {
        name: 'atx-heading',
        meta: { level },
        text: '#'.repeat(level) + ' ' + headingText,
      })
    }

    if (!newBlock) return

    // 替换块并定位光标
    parentBlock.replaceWith(newBlock, 'user')
    const cursorTarget = newBlock.firstContentInDescendant()
    if (cursorTarget && typeof cursorTarget.setCursor === 'function') {
      cursorTarget.setCursor(cursorTarget.text.length, cursorTarget.text.length, true)
    }
  }

  return <div ref={hostRef} className="muya-editor-host" inert={props.disabled} aria-label="文章编辑器" />
})
