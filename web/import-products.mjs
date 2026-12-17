import console from 'node:console'
import { readdir, writeFile, mkdir } from 'node:fs/promises'
import { relative, join, extname, basename } from 'node:path'
const root = 'public/products'
const names = [
  '羊绒套头衫',
  '羊绒开衫',
  '羊绒大衣',
  '羊绒外套',
  '羊绒马甲',
  '羊绒裤装',
  '羊绒裙装',
  '羊绒套装',
  '羊绒围巾',
]
const items = []
async function scan(dir) {
  for (const f of await readdir(dir, { withFileTypes: true })) {
    const file = join(dir, f.name)
    if (f.isDirectory()) {
      await scan(file)
      continue
    }
    if (!f.isFile() || !/\.(jpg|jpeg|png|webp)$/i.test(f.name)) continue
    const path = relative(root, file).split(/[\\/]/)
    const title = basename(file, extname(file))
    const type = names.indexOf(path[1])
    if (!['女装', '男装', '中性', '配饰'].includes(path[0]) || type === -1) {
      console.warn('未识别分类', file)
      continue
    }
    items.push({
      id: 'local-' + path.join('/'),
      group: path[0],
      type,
      title,
      url: '/products/' + path.map(encodeURIComponent).join('/'),
    })
  }
}
await mkdir(root, { recursive: true })
await scan(root)
await writeFile('src/examples/local.json', JSON.stringify({ items }, null, 2) + '\n')
console.log('本地样品数量', items.length)
