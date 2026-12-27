/**
 * Dove vanno i nomi sulla cartina: a risposta data quelli dei posti della
 * domanda, le pillole, e poi quelli dei paesi che ci stanno, dal piu' grande.
 * Si rifanno solo quando si ridisegna la cartina, perché dipendono dalla scala
 * e non da dove la si e' spostata.
 */

import type { PuntoXY } from './geometria'

/** Una pillola: il nome di un posto della domanda. */
export interface NomeForte {
  id: string
  xy: PuntoXY
  testo: string
  classe: string
  bandiera?: string
  /**
   * Quanto sta sopra il punto il bordo del posto, in unita' della cartina: il nome ci va sopra, e non
   * copre quel che dice. Zero per i pallini e i fiumi; null per chi il nome lo tiene dentro comunque.
   */
  sopra: number | null
  /** Un paese di contorno, e quanto e' largo: il suo nome c'e' solo se ci sta, come quelli scritti sulla carta. */
  largo?: number
}

/** Il nome di un paese di contorno: c'e' solo se ci sta. */
export interface NomePaese {
  id: string
  xy: PuntoXY
  testo: string
  /** Quanto e' largo il paese, in unita' della cartina. */
  largo: number
}

export interface NomiDisposti {
  /** Lo spostamento di ogni pillola dal suo posto, in pixel, nello stesso ordine; null se non c'e' posto. */
  forti: Array<PuntoXY | null>
  paesi: NomePaese[]
}

/** Quanto e' alto un nome, in pixel. */
const ALTEZZA = 21
/** Sotto questa larghezza sullo schermo un paese di contorno resta senza nome. */
const PAESE_MINIMO = 38

/** Un posto alto piu' di cosi' sullo schermo, sopra il suo punto, il nome lo tiene dentro. */
const DENTRO = 40
/** Fra il bordo di un posto e il suo nome: un pallino acceso, o il cerchio attorno a un posto piccolo. */
const STACCO = 7
const STACCO_PICCOLO = 28

/** Di quanto sale il nome di un posto, in pixel: niente se ci sta dentro. */
function salita(sopra: number | null, k: number): number {
  if (sopra === null || sopra * k > DENTRO) return 0
  const bordo = sopra === 0 ? STACCO : Math.max(sopra * k + STACCO, STACCO_PICCOLO)
  return bordo + ALTEZZA / 2
}

/** Dove provare un nome della risposta che cadrebbe su un altro: in mezze larghezze e in righe. */
const SPOSTAMENTI: ReadonlyArray<readonly [number, number]> = [
  [0, 0],
  [0, 1],
  [0, -1],
  [1, 0],
  [-1, 0],
  [0, 2],
  [0, -2],
  [1, 1],
  [-1, 1],
  [1, -1],
  [-1, -1],
  [0, 3],
  [0, -3],
]

export function disponi(forti: readonly NomeForte[], paesi: readonly NomePaese[], k: number): NomiDisposti {
  const occupati: Array<[number, number, number, number]> = []
  const coperto = (x: number, y: number, w: number, h: number) => {
    let area = 0
    for (const [a, b, c, d] of occupati) {
      const larghezza = Math.min(x + w, c) - Math.max(x, a)
      const altezza = Math.min(y + h, d) - Math.max(y, b)
      if (larghezza > 0 && altezza > 0) area += larghezza * altezza
    }
    return area
  }

  // Prima di tutto i posti della risposta: un nome sopra il pallino, o sopra il cerchio, li nasconderebbe.
  for (const n of forti) {
    const su = salita(n.sopra, k)
    if (su === 0) continue
    const [x, y, r] = [n.xy[0] * k, n.xy[1] * k, su - ALTEZZA / 2 - 1]
    occupati.push([x - Math.min(r, 22), y - r, x + Math.min(r, 22), y + Math.min(r, 22)])
  }

  // I nomi della risposta ci devono essere tutti: uno che cadrebbe su un altro prova le righe sopra e
  // sotto, poi di lato, e se non c'e' posto da nessuna parte prende quello dove copre meno.
  const spostati = forti.map((n): PuntoXY | null => {
    if (n.largo !== undefined && n.largo * k <= PAESE_MINIMO) return null
    const w = n.testo.length * 6.6 + (n.bandiera ? 30 : 14)
    const x = n.xy[0] * k - w / 2
    const su = salita(n.sopra, k)
    const y = n.xy[1] * k - su - ALTEZZA / 2
    let meno = Infinity
    let scelto: PuntoXY = [0, 0]
    for (const [mezze, righe] of SPOSTAMENTI) {
      const dx = mezze * (w / 2 + 4)
      const dy = righe * (ALTEZZA + 3)
      const area = coperto(x + dx, y + dy, w, ALTEZZA)
      if (area < meno) [meno, scelto] = [area, [dx, dy]]
      if (area === 0) break
    }
    if (n.largo !== undefined && meno > 0) return null
    occupati.push([x + scelto[0], y + scelto[1], x + scelto[0] + w, y + scelto[1] + ALTEZZA])
    return [scelto[0], scelto[1] - su]
  })

  const presi = new Set(forti.map((n) => n.id))
  // I paesi dal piu' grande sullo schermo: i piccoli, se non c'e' posto, restano senza nome.
  const stanno = paesi.filter((n) => {
    if (n.largo * k <= PAESE_MINIMO || presi.has(n.id)) return false
    const w = n.testo.length * 6.6 + 14
    const x = n.xy[0] * k - w / 2
    const y = n.xy[1] * k - ALTEZZA / 2
    if (coperto(x, y, w, ALTEZZA) > 0) return false
    occupati.push([x, y, x + w, y + ALTEZZA])
    return true
  })
  return { forti: spostati, paesi: stanno }
}
