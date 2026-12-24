import { describe, expect, it } from 'vitest'
import { forme, lineeDi, type Topologia } from '@shared/topojson'
import { aggiungi, formaDi, livelloPer, pesiDi, puntiAl, type Foglio } from '../forme'
import { formaSotto, formaVicina, proietta, proiezione } from '../geometria'
import { disponi } from '../nomi'

const p = proiezione(180)

function rettangolo(o: number, s: number, e: number, n: number): Array<[number, number]> {
  return [
    [o, s],
    [e, s],
    [e, n],
    [o, n],
    [o, s],
  ]
}

/** Una costa frastagliata, sempre la stessa: un cerchio che trema. */
function costa(punti = 2000): Array<[number, number]> {
  const linea = Array.from({ length: punti }, (_, i): [number, number] => {
    const a = (i / punti) * Math.PI * 2
    const r = 20 + Math.sin(i * 1.7) * 0.4 + Math.sin(i * 0.31) * 1.5
    return [Math.cos(a) * r, Math.sin(a) * r]
  })
  return [...linea, linea[0]]
}

const forma = (id: string, anelli: Array<Array<[number, number]>>) => formaDi(proietta(id, anelli, p, true))

/** Un tracciato finto, che ricorda i punti di ogni pezzo. */
function finto() {
  const pezzi: Array<Array<[number, number]>> = []
  return {
    pezzi,
    moveTo: (x: number, y: number) => void pezzi.push([[x, y]]),
    lineTo: (x: number, y: number) => void pezzi[pezzi.length - 1].push([x, y]),
    closePath: () => {},
  }
}

const foglio = (k: number, x: number, y: number): Foglio => ({ k, x, y, w: 400, h: 400, punti: 1, svelto: false })

function dentro(x: number, y: number, a: Array<[number, number]>): boolean {
  let si = false
  for (let i = 0, j = a.length - 1; i < a.length; j = i, i += 1) {
    if (a[i][1] > y !== a[j][1] > y && x < ((a[j][0] - a[i][0]) * (y - a[i][1])) / (a[j][1] - a[i][1]) + a[i][0]) si = !si
  }
  return si
}

describe('i punti che servono a ogni scala', () => {
  it('i capi pesano sempre, e un punto in mezzo a una riga niente', () => {
    const pesi = pesiDi(Float64Array.from([0, 0, 5, 0, 10, 0, 10, 3]))
    expect(pesi[0]).toBe(Infinity)
    expect(pesi[3]).toBe(Infinity)
    expect(pesi[1]).toBeCloseTo(0)
    expect(pesi[2]).toBeGreaterThan(1)
  })

  it('da lontano sono pochi, da vicino tutti, e l’errore resta sotto un terzo di pixel', () => {
    const [anello] = forma('a', [costa()]).anelli
    const quanti = [1, 4, 16, 300].map((k) => puntiAl(anello, livelloPer(k)).length)
    expect(quanti[0]).toBeLessThan(quanti[3] / 4)
    expect([...quanti].sort((a, b) => a - b)).toEqual(quanti)
    expect(quanti[3]).toBe(anello.punti.length)

    const k = 4
    const scelti = puntiAl(anello, livelloPer(k))
    for (let i = 0; i < anello.punti.length; i += 2) {
      let vicino = Infinity
      for (let j = 2; j < scelti.length; j += 2) {
        const [ax, ay, bx, by] = scelti.subarray(j - 2, j + 2)
        const l = (bx - ax) ** 2 + (by - ay) ** 2
        const t = l > 0 ? Math.max(0, Math.min(1, ((anello.punti[i] - ax) * (bx - ax) + (anello.punti[i + 1] - ay) * (by - ay)) / l)) : 0
        vicino = Math.min(vicino, Math.hypot(anello.punti[i] - ax - t * (bx - ax), anello.punti[i + 1] - ay - t * (by - ay)))
      }
      expect(vicino * k).toBeLessThan(0.31)
    }
  })
})

describe('il disegno di un pezzo di mondo', () => {
  it('una forma fuori dal foglio non si disegna', () => {
    const t = finto()
    expect(aggiungi(t, forma('a', [rettangolo(100, 0, 110, 10)]), foglio(4, 200, 200))).toBe(false)
    expect(t.pezzi).toEqual([])
  })

  it('da vicino salta i tratti di fuori, e dentro il foglio non cambia niente', () => {
    const f = forma('a', [costa(6000)])
    // Il bordo destro del cerchio, da vicino.
    const vicino = foglio(300, -20 * 300 + 200, 200)
    const t = finto()
    aggiungi(t, f, vicino)
    const [disegnato] = t.pezzi
    expect(disegnato.length).toBeLessThan(f.anelli[0].punti.length / 2 / 5)

    const intero: Array<[number, number]> = []
    const a = f.anelli[0].punti
    for (let i = 0; i < a.length; i += 2) intero.push([a[i] * vicino.k + vicino.x, a[i + 1] * vicino.k + vicino.y])
    for (let x = 3; x < 400; x += 13) {
      for (let y = 3; y < 400; y += 13) expect(dentro(x, y, disegnato)).toBe(dentro(x, y, intero))
    }
  })
})

describe('i tocchi su paesi e mari', () => {
  const fuori = forma('fuori', [rettangolo(0, 0, 20, 20), rettangolo(8, 8, 12, 12)])
  const dentroIlBuco = forma('dentro', [rettangolo(9, 9, 11, 11)])
  const y = (lat: number) => p.punto(0, lat)[1]

  it('il buco non e’ del paese che lo circonda', () => {
    expect(formaSotto(4, y(4), [fuori, dentroIlBuco])).toBe('fuori')
    expect(formaSotto(10, y(10), [fuori, dentroIlBuco])).toBe('dentro')
    expect(formaSotto(8.5, y(10), [fuori, dentroIlBuco])).toBe(null)
    expect(formaSotto(30, y(4), [fuori, dentroIlBuco])).toBe(null)
  })

  it('un dito vicino a un’isola piccola la prende, uno lontano no', () => {
    const isola = [forma('isola', [rettangolo(40, 0, 40.5, 0.5)])]
    expect(formaVicina(41.5, y(0.2), 8, isola)).toBe('isola')
    expect(formaVicina(45, y(0.2), 8, isola)).toBe(null)
  })
})

describe('le linee della carta', () => {
  it('un confine si traccia una volta sola, e la costa a parte', () => {
    // Due quadrati accanto: l'arco 0 e' il lato in comune.
    const topo: Topologia = {
      type: 'Topology',
      arcs: [
        [[1, 0], [1, 1]],
        [[1, 1], [0, 1], [0, 0], [1, 0]],
        [[1, 0], [2, 0], [2, 1], [1, 1]],
      ],
      objects: {
        countries: {
          type: 'GeometryCollection',
          geometries: [
            { type: 'Polygon', id: '1', arcs: [[0, 1]] },
            { type: 'Polygon', id: '2', arcs: [[~0, 2]] },
          ],
        },
      },
    }
    const linee = lineeDi(topo, forme(topo, 'countries'))
    expect(linee.confini).toHaveLength(1)
    expect(linee.coste).toHaveLength(2)
  })
})

describe('i nomi', () => {
  it('le pillole non si coprono, e i paesi di contorno cedono il posto', () => {
    const forte = (id: string) => ({ id, xy: [10, 10] as [number, number], testo: 'Lussemburgo', classe: '', sopra: false })
    const paese = (id: string, x: number, largo = 30) => ({ id, xy: [x, 10] as [number, number], testo: 'Francia', largo })
    const d = disponi([forte('a'), forte('b')], [paese('sotto', 10), paese('b', 60), paese('lontano', 90), paese('piccolo', 140, 2)], 4)
    expect(d.forti[0]).toEqual([0, 0])
    expect(d.forti[1]).not.toEqual([0, 0])
    expect(d.paesi.map((n) => n.id)).toEqual(['lontano'])
  })
})
