import { describe, expect, it } from 'vitest'
import { originAddress, parseMobileAddress } from './mobileAddress'

describe('大屏手机二维码地址', () => {
  it('HTTPS 域名和电脑局域网地址解析到定制首页', () => {
    expect(parseMobileAddress('https://yunglow.example/try-on?screen=1', false)).toEqual({
      url: 'https://yunglow.example/',
      secure: true,
      fallback: false,
    })
    expect(parseMobileAddress('http://192.168.1.28:5173/some/path', true)).toEqual({
      url: 'http://192.168.1.28:5173/',
      secure: false,
      fallback: true,
    })
  })

  it('阻止扫码回到电脑自己的 loopback 地址', () => {
    for (const value of [
      'http://localhost:5173',
      'http://127.0.0.1:5173',
      'http://127.0.2.1',
      'http://[::1]:5173',
      'http://0.0.0.0:5173',
    ]) {
      expect(parseMobileAddress(value, false).url).toBeNull()
    }
  })

  it('拒绝脚本协议与内嵌账号密码', () => {
    expect(parseMobileAddress('javascript:alert(1)', false).url).toBeNull()
    expect(parseMobileAddress('https://user:pass@example.test', false).url).toBeNull()
  })

  it('未填写局域网地址时报告无法从手机访问的本机预览地址', () => {
    expect(originAddress('http://localhost:5173')).toEqual({
      url: null,
      secure: false,
      fallback: true,
    })
  })
})
