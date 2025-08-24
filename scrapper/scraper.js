import { execFile } from 'child_process'
import fs from 'fs'
import fsp from 'fs/promises'
import path from 'path'
import minimist from 'minimist'
import fg from 'fast-glob'
import { load as loadHtml } from 'cheerio'
import { promisify } from 'util'

const sleep = promisify(setTimeout)

function run(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    const p = execFile(cmd, args, opts, (err, stdout, stderr) => {
      if (err) {
        err.stdout = stdout
        err.stderr = stderr
        reject(err)
        return
      }
      resolve({ stdout, stderr })
    })
    p.stdout && p.stdout.pipe(process.stdout)
    p.stderr && p.stderr.pipe(process.stderr)
  })
}

function validateUrl(url) {
  try {
    new URL(url)
    return true
  } catch {
    return false
  }
}

function escapeHtml(text) {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function parseArgs() {
  const argv = minimist(process.argv.slice(2))
  const url = argv.url
  const keyword = argv.keyword
  if (!url || !keyword) {
    console.error('Usage: ./scraper --url <url> --keyword <keyword>')
    process.exit(1)
  }
  if (!validateUrl(url)) {
    console.error(`Ошибка: некорректный URL '${url}'`)
    process.exit(1)
  }
  return { url, keyword }
}

async function runWget(url, outDir, retries = 3) {
  console.log(`Скачивание сайта: ${url}`)
  if (fs.existsSync(outDir)) await fsp.rm(outDir, { recursive: true, force: true })
  await fsp.mkdir(outDir, { recursive: true })
  const args = [
    '--mirror',
    '--convert-links',
    '--adjust-extension',
    '--page-requisites',
    '--no-parent',
    '--no-host-directories',
    '--directory-prefix', outDir,
    url,
  ]
  
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      await run('wget', args)
      console.log('Скачивание завершено успешно')
      return
    } catch (err) {
      console.error(`Попытка ${attempt}/${retries} неудачна: ${err.message}`)
      if (attempt === retries) {
        throw new Error(`Не удалось скачать сайт после ${retries} попыток: ${err.message}`)
      }
      console.log(`Повтор через 2 секунды...`)
      await sleep(2000)
    }
  }
}

function randomInt(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min
}

function chooseRandom(arr, n) {
  const a = arr.slice()
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a.slice(0, n)
}

function insertInText(text, insert) {
  const pos = randomInt(0, text.length)
  return text.slice(0, pos) + ' ' + insert + ' ' + text.slice(pos)
}

async function modifyHtmlFile(filePath, keyword, safeKeyword) {
  const html = await fsp.readFile(filePath, 'utf8')
  const $ = loadHtml(html, { decodeEntities: false })
  
  const title = $('title').first()
  if (title.length === 0) {
    const head = $('head').first()
    if (head.length > 0) head.append(`<title>${safeKeyword}</title>`)
    else $('html').prepend(`<head><title>${safeKeyword}</title></head>`)
  } else {
    const current = title.text()
    title.text((current + ' ' + keyword).trim())
  }
  
  const h1 = $('h1').first()
  if (h1.length === 0) {
    const body = $('body').first()
    if (body.length > 0) body.prepend(`<h1>${safeKeyword}</h1>`)
    else $.root().append(`<h1>${safeKeyword}</h1>`)
  } else {
    const t = h1.text()
    h1.text((t + ' ' + keyword).trim())
  }
  
  const candidates = []
  $('p, span, li, a').each((_, el) => {
    const t = $(el).text()
    if (t && t.trim().length > 0) candidates.push(el)
  })
  
  if (candidates.length > 0) {
    const n = Math.min(candidates.length, randomInt(3, 6))
    const picks = chooseRandom(candidates, n)
    for (const el of picks) {
      const t = $(el).text()
      $(el).text(insertInText(t, keyword))
    }
  }
  
  $('img').each((_, el) => {
    const alt = $(el).attr('alt')
    if (alt) {
      if (Math.random() < 0.7) $(el).attr('alt', (alt + ' ' + keyword).trim())
    } else {
      if (Math.random() < 0.4) $(el).attr('alt', keyword)
    }
  })
  
  await fsp.writeFile(filePath, $.html(), 'utf8')
}

async function modifyHtmlFiles(rootDir, keyword) {
  const safeKeyword = escapeHtml(keyword)
  const entries = await fg(['**/*.html', '**/*.htm'], { cwd: rootDir, dot: true })
  
  console.log(`Модификация ${entries.length} HTML файлов`)
  
  const tasks = entries.map(rel => {
    const full = path.join(rootDir, rel)
    return modifyHtmlFile(full, keyword, safeKeyword)
  })
  
  await Promise.all(tasks)
  console.log('Модификация HTML завершена')
}

async function writeNginxConf(root) {
  const conf = `server {
    listen 8008 default_server;
    server_name _;
    root ${root};
    index index.html index.htm;
    location / {
        try_files $uri $uri/ /index.html;
    }
}
`
  await fsp.mkdir('/etc/nginx/conf.d', { recursive: true })
  await fsp.writeFile('/etc/nginx/conf.d/scraped.conf', conf, 'utf8')
}

async function deploySite(srcDir, dstDir) {
  console.log(`Деплой сайта в ${dstDir}`)
  if (fs.existsSync(dstDir)) await fsp.rm(dstDir, { recursive: true, force: true })
  await fsp.mkdir(path.dirname(dstDir), { recursive: true })
  await copyRecursive(srcDir, dstDir)
  console.log('Деплой завершен')
}

async function copyRecursive(src, dst) {
  const st = await fsp.stat(src)
  if (st.isDirectory()) {
    await fsp.mkdir(dst, { recursive: true })
    const items = await fsp.readdir(src)
    for (const name of items) {
      await copyRecursive(path.join(src, name), path.join(dst, name))
    }
  } else {
    await fsp.copyFile(src, dst)
  }
}

async function nginxReload() {
  try {
    await run('nginx', ['-s', 'reload'])
  } catch {}
}

async function main() {
  console.log('Запуск скрипта скачивания и модификации сайта')
  const { url, keyword } = parseArgs()
  const tmpDir = '/tmp/site_download'
  const outRoot = '/var/www/site'
  
  console.log(`URL: ${url}`)
  console.log(`Ключевое слово: ${keyword}`)
  
  await runWget(url, tmpDir)
  await modifyHtmlFiles(tmpDir, keyword)
  
  console.log('Создание конфигурации nginx')
  await writeNginxConf(outRoot)
  
  await deploySite(tmpDir, outRoot)
  
  console.log('Перезагрузка nginx')
  await nginxReload()
  
  console.log('Скрипт выполнен успешно')
}

main().catch(err => {
  console.error(String(err && err.message || err))
  process.exit(1)
})
