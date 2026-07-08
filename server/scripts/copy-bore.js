/**
 * 将 bore/ 二进制文件复制到 dist/ 目录
 * 在 tsc 编译后执行
 */
const fs = require('fs')
const path = require('path')

const srcDir = path.join(__dirname, '..', 'bore')
const destDir = path.join(__dirname, '..', 'dist', 'bore')

if (!fs.existsSync(srcDir)) {
  console.log('  ⚠️  bore/ 目录不存在，跳过复制')
  process.exit(0)
}

// 创建目标目录
fs.mkdirSync(destDir, { recursive: true })

// 复制所有文件
const files = fs.readdirSync(srcDir)
let copied = 0
for (const file of files) {
  const src = path.join(srcDir, file)
  const dest = path.join(destDir, file)
  // 只复制文件，跳过子目录
  if (fs.statSync(src).isFile()) {
    fs.copyFileSync(src, dest)
    copied++
  }
}

console.log(`  ✅ 编译完成 → dist/ (bore 二进制已复制 ${copied} 个文件)`)
