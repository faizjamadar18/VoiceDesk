import { describe, expect, it } from 'vitest'
import { thumbnailSizeForDisplay } from './screen-capture'

describe('screen capture dimensions', () => {
  it.each([
    ['cursor', 2560, 1440, 1920, 1080],
    ['drawing', 2560, 1600, 1280, 800],
    ['drawing', 2560, 1440, 1422, 800],
    ['cursor', 5120, 1440, 2844, 800],
    ['cursor', 1440, 5120, 800, 2844],
    ['drawing', 1600, 2560, 800, 1280],
    ['cursor', 7680, 1000, 3072, 400],
    ['drawing', 1000, 7680, 400, 3072],
    ['cursor', 1024, 640, 1024, 640],
    ['drawing', 900, 600, 900, 600]
  ] as const)('sizes a %s capture of %i × %i without stretching', (mode, width, height, expectedWidth, expectedHeight) => {
    const display = {
      id: 1,
      bounds: { x: 0, y: 0, width, height },
      size: { width, height },
      scaleFactor: 1
    }
    expect(thumbnailSizeForDisplay(display, mode)).toEqual({
      width: expectedWidth,
      height: expectedHeight
    })
  })
})
