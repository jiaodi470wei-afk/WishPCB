import {exportImages,recorder} from './auto-image.mjs'

await exportImages(process.argv.slice(2),recorder)
