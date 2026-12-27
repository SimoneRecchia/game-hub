/**
 * Le forme della cartina pronte da disegnare: proiettate, divise in anelli con
 * il loro riquadro, e con i punti che servono a ogni scala.
 *
 * Il mondo a 1:50 milioni sono centomila punti, e sul mondo intero, largo come
 * un telefono, la maggior parte cade nello stesso pixel. Ogni punto ha un peso,
 * quanto si sbaglierebbe togliendolo (Douglas-Peucker, fatto una volta sola), e
 * per una scala bastano i punti che pesano piu' di un terzo di pixel. Il disegno
 * poi salta gli anelli fuori dallo schermo, e di quelli a cavallo i tratti che
 * stanno tutti dalla stessa parte: da vicino non si disegna il mondo intero.
 */

import type { LineeProiettate } from './geometria'

/** Una linea, o un anello: le coordinate in fila, `x0 y0 x1 y1…`. */
export interface Anello {
  punti: Float64Array
  /** Di quanto si sbaglia senza quel punto, in unita' della cartina. */
  pesi: Float32Array
  x0: number
  y0: number
  x1: number
  y1: number
  /** I punti che servono a ogni livello, fatti alla prima richiesta. */
  livelli: Array<Float64Array | undefined>
}

export interface FormaCartina extends LineeProiettate {
  anelli: Anello[]
}

/** Un giro del mondo, in unita' della cartina: ogni quanto si ripete, andando di lato. */
export const GIRO = 360

/** L'errore ammesso, in pixel, quando si toglie un punto. */
const ERRORE = 0.3
/** Oltre questo livello — 256 pixel per grado — ci sono tutti i punti. */
const LIVELLO_MASSIMO = 8

/** Quanto pesa ogni punto di una linea: Douglas-Peucker con una pila, senza buttare via niente. */
export function pesiDi(a: Float64Array): Float32Array {
  const n = a.length / 2
  const pesi = new Float32Array(n)
  if (n === 0) return pesi
  pesi[0] = Infinity
  pesi[n - 1] = Infinity
  const pila: Array<[number, number, number]> = [[0, n - 1, Infinity]]
  while (pila.length > 0) {
    const [da, al, tetto] = pila.pop()!
    if (al - da < 2) continue
    const ax = a[da * 2]
    const ay = a[da * 2 + 1]
    const dx = a[al * 2] - ax
    const dy = a[al * 2 + 1] - ay
    const l = dx * dx + dy * dy
    let lontano = da + 1
    let massimo = -1
    for (let i = da + 1; i < al; i += 1) {
      const px = a[i * 2] - ax
      const py = a[i * 2 + 1] - ay
      const t = l > 0 ? Math.max(0, Math.min(1, (px * dx + py * dy) / l)) : 0
      const ex = px - t * dx
      const ey = py - t * dy
      const d = ex * ex + ey * ey
      if (d > massimo) {
        massimo = d
        lontano = i
      }
    }
    // Mai piu' del punto da cui dipende: a ogni livello resta una linea di Douglas-Peucker.
    const peso = Math.min(tetto, Math.sqrt(massimo))
    pesi[lontano] = peso
    pila.push([da, lontano, peso], [lontano, al, peso])
  }
  return pesi
}

function anelloDi(punti: Float64Array): Anello {
  let x0 = Infinity
  let y0 = Infinity
  let x1 = -Infinity
  let y1 = -Infinity
  for (let i = 0; i < punti.length; i += 2) {
    const x = punti[i]
    const y = punti[i + 1]
    if (x < x0) x0 = x
    if (x > x1) x1 = x
    if (y < y0) y0 = y
    if (y > y1) y1 = y
  }
  return { punti, pesi: pesiDi(punti), x0, y0, x1, y1, livelli: [] }
}

export function formaDi(l: LineeProiettate): FormaCartina {
  return { ...l, anelli: l.linee.map(anelloDi) }
}

/** Il livello di una scala: ogni livello vale fino al doppio dei pixel per grado di quello prima. */
export function livelloPer(k: number): number {
  return Math.max(0, Math.min(LIVELLO_MASSIMO, Math.ceil(Math.log2(Math.max(k, 1)))))
}

/** I punti di un anello che servono a un livello. */
export function puntiAl(a: Anello, livello: number): Float64Array {
  if (livello >= LIVELLO_MASSIMO) return a.punti
  const gia = a.livelli[livello]
  if (gia) return gia
  const soglia = ERRORE / 2 ** livello
  let quanti = 0
  for (const p of a.pesi) if (p >= soglia) quanti += 1
  const scelti = new Float64Array(quanti * 2)
  let j = 0
  for (let i = 0; i < a.pesi.length; i += 1) {
    if (a.pesi[i] < soglia) continue
    scelti[j] = a.punti[i * 2]
    scelti[j + 1] = a.punti[i * 2 + 1]
    j += 2
  }
  a.livelli[livello] = scelti
  return scelti
}

/** Un pezzo di mondo su un foglio: la scala, dove cade l'origine, e quanto e' grande il foglio. */
export interface Foglio {
  k: number
  x: number
  y: number
  w: number
  h: number
  /** I pixel veri per ogni pixel del foglio. */
  punti: number
  /** Un livello di dettaglio in meno: per un disegno che si guarda solo mentre si muove. */
  svelto: boolean
}

type Tracciato = Pick<Path2D, 'moveTo' | 'lineTo'>

/** Quanto oltre il bordo del foglio si disegna ancora: il tratto piu' largo di un fiume, e un po'. */
const OLTRE = 8

/** I giri in cui un tratto di mondo cade sul foglio, piu' un margine in pixel: di quanto spostarlo, ogni volta. */
export function giriSul(f: Pick<Foglio, 'k' | 'x' | 'w'>, x0: number, x1: number, oltre = OLTRE): number[] {
  const primo = Math.ceil(((-oltre - f.x) / f.k - x1) / GIRO)
  const ultimo = Math.floor(((f.w + oltre - f.x) / f.k - x0) / GIRO)
  return Array.from({ length: Math.max(0, ultimo - primo + 1) }, (_, i) => (primo + i) * GIRO)
}

/** Da che parte del foglio sta un punto: zero se ci cade dentro. */
function lato(x: number, y: number, f: Foglio): number {
  return (x < -OLTRE ? 1 : x > f.w + OLTRE ? 2 : 0) | (y < -OLTRE ? 4 : y > f.h + OLTRE ? 8 : 0)
}

/**
 * Aggiunge una forma a un tracciato, in pixel del foglio. Dice se c'era
 * qualcosa da disegnare.
 *
 * Un punto si salta quando lui, l'ultimo disegnato e il prossimo stanno tutti
 * oltre lo stesso bordo: la linea che li unisce passa comunque di fuori, e quel
 * che si vede non cambia.
 */
export function aggiungi(tracciato: Tracciato, forma: FormaCartina, f: Foglio): boolean {
  const livello = Math.max(0, livelloPer(f.k) - (f.svelto ? 1 : 0))
  let qualcosa = false
  for (const anello of forma.anelli) {
    if (anello.y1 * f.k + f.y < -OLTRE || anello.y0 * f.k + f.y > f.h + OLTRE) continue
    const giri = giriSul(f, anello.x0, anello.x1)
    if (giri.length === 0) continue
    const a = puntiAl(anello, livello)
    if (a.length < 4) continue
    qualcosa = true
    for (const giro of giri) traccia(tracciato, a, forma.chiusa, giro === 0 ? f : { ...f, x: f.x + giro * f.k })
  }
  return qualcosa
}

function traccia(tracciato: Tracciato, a: Float64Array, chiusa: boolean, f: Foglio): void {
  let x = a[0] * f.k + f.x
  let y = a[1] * f.k + f.y
  tracciato.moveTo(x, y)
  let ultimo = lato(x, y, f)
  x = a[2] * f.k + f.x
  y = a[3] * f.k + f.y
  let qui = lato(x, y, f)
  for (let i = 4; i < a.length; i += 2) {
    const nx = a[i] * f.k + f.x
    const ny = a[i + 1] * f.k + f.y
    const dopo = lato(nx, ny, f)
    if ((ultimo & qui & dopo) === 0) {
      tracciato.lineTo(x, y)
      ultimo = qui
    }
    x = nx
    y = ny
    qui = dopo
  }
  tracciato.lineTo(x, y)
  // Una linea fino al primo punto, e non closePath: Chrome a ogni closePath rifa' il riquadro di tutto il
  // tracciato, e con migliaia di isole era un terzo di secondo a disegno.
  if (chiusa) tracciato.lineTo(a[0] * f.k + f.x, a[1] * f.k + f.y)
}
