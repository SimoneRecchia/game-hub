import { beforeEach, describe, expect, it, vi } from 'vitest'

/** Un DOM quanto basta: bottoni con un riquadro, dentro una pagina. */
class Finto {
  attributi = new Set<string>()
  clic = 0
  isConnected = true
  spento = false
  touchAction = 'manipulation'
  parentElement: Finto | null = null
  scrollHeight = 0
  clientHeight = 0
  constructor(
    public tasto = true,
    public riquadro = { left: 0, top: 0, right: 40, bottom: 40 },
  ) {}
  closest(): Finto | null {
    return this.tasto ? this : (this.parentElement?.closest() ?? null)
  }
  matches(s: string): boolean {
    return s.startsWith(':disabled') ? this.spento : this.tasto
  }
  contains(altro: unknown): boolean {
    for (let e = altro as Finto | null; e; e = e.parentElement) if (e === this) return true
    return false
  }
  getBoundingClientRect() {
    return this.riquadro
  }
  setAttribute(n: string) {
    this.attributi.add(n)
  }
  removeAttribute(n: string) {
    this.attributi.delete(n)
  }
  hasAttribute(n: string) {
    return this.attributi.has(n)
  }
  dispatchEvent(e: { tipo: string; detail: number }) {
    // Con `detail` zero un gioco lo prenderebbe per un clic della tastiera.
    if (e.tipo === 'click' && e.detail === 1) this.clic += 1
  }
  get giu() {
    return this.attributi.has('data-premuto')
  }
}

const ascolta = new Map<string, (e: unknown) => void>()
const pagina = { scrollHeight: 0, clientHeight: 0 }

const punta = (tipo: string, target: Finto, o: Record<string, unknown> = {}) =>
  ascolta.get(`pointer${tipo}`)!({ target, pointerId: 1, pointerType: 'touch', button: 0, clientX: 20, clientY: 20, ...o })

/** Il clic del browser; dice se qualcuno lo ha fermato. */
function clicVero(target: Finto): boolean {
  let fermato = false
  const ferma = () => (fermato = true)
  ascolta.get('click')!({ target, isTrusted: true, detail: 1, preventDefault: ferma, stopImmediatePropagation: ferma })
  return fermato
}

describe('i tasti', () => {
  let tasto: Finto

  beforeEach(async () => {
    vi.useFakeTimers()
    vi.resetModules()
    ascolta.clear()
    pagina.scrollHeight = pagina.clientHeight = 600
    const documento = {
      body: null,
      scrollingElement: pagina,
      addEventListener: (n: string, f: (e: unknown) => void) => ascolta.set(n, f),
    }
    vi.stubGlobal('Element', Finto)
    vi.stubGlobal('document', documento)
    vi.stubGlobal(
      'MouseEvent',
      class {
        detail: number
        constructor(
          public tipo: string,
          o: { detail: number },
        ) {
          this.detail = o.detail
        }
      },
    )
    vi.stubGlobal('window', { setTimeout, clearTimeout, addEventListener: () => {} })
    vi.stubGlobal('getComputedStyle', (e: Finto) => ({ touchAction: e.touchAction, overflowY: 'visible' }))
    vi.advanceTimersByTime(10_000)
    ;(await import('../premuto')).installaPremuto()
    tasto = new Finto()
  })

  it('un tocco velocissimo si vede lo stesso', () => {
    punta('down', tasto)
    expect(tasto.giu).toBe(true)
    vi.advanceTimersByTime(8)
    punta('up', tasto)
    vi.advanceTimersByTime(80)
    expect(tasto.giu).toBe(true)
    vi.advanceTimersByTime(30)
    expect(tasto.giu).toBe(false)
  })

  it('dove si scorre aspetta un attimo, e scorrendo non si accende', () => {
    pagina.scrollHeight = 2_000
    punta('down', tasto)
    vi.advanceTimersByTime(30)
    punta('cancel', tasto)
    vi.advanceTimersByTime(300)
    expect(tasto.giu).toBe(false)
    expect(tasto.clic).toBe(0)
    punta('down', tasto)
    vi.advanceTimersByTime(20)
    punta('up', tasto)
    expect(tasto.giu).toBe(true)
  })

  it('il clic del browser basta: non se ne aggiunge un altro', () => {
    punta('down', tasto)
    punta('up', tasto)
    expect(clicVero(tasto)).toBe(false)
    vi.advanceTimersByTime(500)
    expect(tasto.clic).toBe(0)
  })

  it('due dita accavallate premono tutti e due i tasti, anche se il browser non lo dice', () => {
    const altro = new Finto(true, { left: 50, top: 0, right: 90, bottom: 40 })
    punta('down', tasto)
    punta('down', altro, { pointerId: 2, clientX: 70 })
    punta('up', tasto)
    punta('up', altro, { pointerId: 2, clientX: 70 })
    vi.advanceTimersByTime(100)
    expect([tasto.clic, altro.clic]).toEqual([1, 1])
  })

  it('un clic del browser che arriva tardi non conta due volte', () => {
    punta('down', tasto)
    punta('up', tasto)
    vi.advanceTimersByTime(100)
    expect(tasto.clic).toBe(1)
    expect(clicVero(tasto)).toBe(true)
    expect(clicVero(tasto)).toBe(false)
  })

  it('il clic finito accanto, perché il tasto e’ sceso, e’ suo', () => {
    const attorno = new Finto(false)
    tasto.parentElement = attorno
    punta('down', tasto, { pointerType: 'mouse', clientY: 1 })
    punta('up', tasto, { pointerType: 'mouse', clientY: 1 })
    expect(clicVero(attorno)).toBe(true)
    vi.advanceTimersByTime(200)
    expect(tasto.clic).toBe(1)
  })

  it('un dito che esce dal tasto lo lascia, e non lo preme', () => {
    punta('down', tasto)
    punta('move', tasto, { clientY: 120 })
    expect(tasto.giu).toBe(false)
    punta('up', tasto, { clientY: 120 })
    vi.advanceTimersByTime(300)
    expect(tasto.clic).toBe(0)
  })

  it('chi segue il dito da se’ si tiene i suoi gesti; le tastiere no', () => {
    tasto.touchAction = 'none'
    punta('down', tasto)
    punta('up', tasto)
    vi.advanceTimersByTime(300)
    expect(tasto.clic).toBe(0)
    tasto.setAttribute('data-tasti')
    punta('down', tasto)
    punta('up', tasto)
    vi.advanceTimersByTime(300)
    expect(tasto.clic).toBe(1)
  })

  it('il tocco che ferma lo scorrimento, e un tasto spento, non premono', () => {
    ascolta.get('scroll')!({})
    punta('down', tasto)
    punta('up', tasto)
    vi.advanceTimersByTime(1_000)
    expect(tasto.clic).toBe(0)
    tasto.spento = true
    punta('down', tasto)
    expect(tasto.giu).toBe(false)
  })
})
