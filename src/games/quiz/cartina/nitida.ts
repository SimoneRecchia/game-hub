/**
 * La carta chiesta al Web Worker, nitida o svelta. Ce n'e' uno solo per tutte le cartine:
 * quella di una domanda a scelta nasce a ogni risposta, e le forme del mondo gli
 * si mandano una volta. Dove un worker non sa disegnare (Safari prima di iOS 17)
 * la risposta e' `null`, e la fa la pagina.
 */

import type { Carta, Colori } from './disegno'
import type { DaDisegnare, Disegnata } from './disegno.worker'
import type { Foglio } from './forme'

/** Dopo quanto che nessuna cartina e' aperta il worker se ne va, con la sua memoria. */
const RIPOSO_MS = 30_000

let lavoratore: Worker | null = null
let nonVa = typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined'
/** Quel che il worker ha gia'. */
let mandati: Partial<Carta> = {}
let n = 0
const attese = new Map<number, (immagine: ImageBitmap | null) => void>()

let aperte = 0
let riposo: ReturnType<typeof setTimeout> | undefined

function spegni(): void {
  lavoratore?.terminate()
  lavoratore = null
  mandati = {}
  for (const rispondi of attese.values()) rispondi(null)
  attese.clear()
}

function rinuncia(): void {
  nonVa = true
  spegni()
}

function accendi(): Worker {
  if (lavoratore) return lavoratore
  lavoratore = new Worker(new URL('./disegno.worker.ts', import.meta.url), { type: 'module' })
  lavoratore.onmessage = ({ data }: MessageEvent<Disegnata>) => {
    const rispondi = attese.get(data.n)
    attese.delete(data.n)
    if (rispondi) rispondi(data.immagine)
    else data.immagine?.close()
    if (!data.immagine) rinuncia()
  }
  lavoratore.onerror = rinuncia
  return lavoratore
}

/** Una cartina si apre: il worker resta acceso finché ce n'e' una. Torna la funzione che la chiude. */
export function apriNitida(): () => void {
  aperte += 1
  clearTimeout(riposo)
  return () => {
    aperte -= 1
    if (aperte === 0) riposo = setTimeout(spegni, RIPOSO_MS)
  }
}

/** Un worker disegna al posto della pagina: allora a meta' di un gesto lo si aspetta, invece di fermarsi. */
export const disegnaDaParte = (): boolean => !nonVa

export function disegnaNitida(carta: Carta, foglio: Foglio, colori: Colori): Promise<ImageBitmap | null> {
  if (nonVa) return Promise.resolve(null)
  return new Promise((risolvi) => {
    try {
      const w = accendi()
      const cambi = Object.fromEntries(
        Object.entries(carta).filter(([campo, valore]) => mandati[campo as keyof Carta] !== valore),
      ) as Partial<Carta>
      n += 1
      const messaggio: DaDisegnare = { n, cambi, foglio, colori }
      attese.set(n, risolvi)
      w.postMessage(messaggio)
      mandati = { ...mandati, ...cambi }
    } catch {
      rinuncia()
      risolvi(null)
    }
  })
}
