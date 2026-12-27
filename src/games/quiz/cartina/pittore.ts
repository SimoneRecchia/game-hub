/**
 * Chi disegna la cartina.
 *
 * Era un SVG, e a ogni passo del dito il browser ridisegnava da capo centomila
 * punti con i loro confini: sui telefoni un decimo di secondo a passo. Adesso
 * la cartina e' un'immagine piu' larga dello schermo, su un canvas: spostarla e
 * ingrandirla vuol dire muovere quell'immagine, che la scheda grafica fa senza
 * ridisegnare niente. Si ridisegna solo quando l'immagine non basta piu' — il
 * dito sta per arrivare al suo bordo, o l'ha ingrandita tanto che si vede
 * sgranata —, e la fa un Web Worker: in fretta, con meno pixel e meno punti,
 * mentre ci si muove, e nitida quando ci si ferma. Si posa quando arriva: il dito
 * non l'aspetta mai. La pagina disegna da se' solo la prima, o dove il worker non sa.
 *
 * I fogli sono quattro, uno sopra l'altro: la carta, che non sa niente della
 * partita; i posti accesi; il posto scelto o quello giusto, da solo perché e'
 * l'unico che si anima (l'opacita' del foglio, niente ridisegni); i nomi dei
 * paesi. Toccare un paese ridisegna un paese, non la cartina.
 *
 * Qui non c'e' React: la vista cambia sessanta volte al secondo, e passare dal
 * suo stato rifarebbe la schermata a ogni passo.
 */

import {
  TOKEN,
  disegnaCarta,
  insieme,
  pixelDi,
  pulisci,
  tondi,
  bordoAdesivo,
  type Carta,
  type Penna,
  type Colori,
} from './disegno'
import { GIRO, giriSul, type Anello, type Foglio, type FormaCartina } from './forme'
import type { Proiezione } from './geometria'
import { apriNitida, disegnaNitida, disegnaDaParte } from './nitida'
import { disponi, type NomeForte, type NomePaese, type NomiDisposti } from './nomi'

export interface Vista {
  /** Pixel per unita' della cartina: all'equatore, per grado. */
  k: number
  x: number
  y: number
}

export type StatoPosto = 'giusta' | 'accettata' | 'scelta' | 'sbagliata' | 'altro' | 'mostra'

export interface Contenuto extends Carta {
  /** I posti accesi, e come. */
  stati: ReadonlyMap<string, StatoPosto>
  nomiForti: readonly NomeForte[]
  nomiPaesi: readonly NomePaese[]
}

/** Quanto l'immagine sporge dallo schermo, per parte: in proporzione, e al massimo in pixel. */
const SPORGE = 0.42
const SPORGE_MASSIMO = 220
/** Di quanto si ingrandisce o si rimpicciolisce l'immagine prima di rifarla. */
const INGRANDITA = 1.35
/** Con quanto anticipo si chiede l'immagine dopo, in millesimi: il tempo di disegnarla. */
const ANTICIPO_MS = 220
/** Dopo quanto che la cartina e' ferma la si ridisegna nitida. */
const FERMA_MS = 110
const DURATA_VOLO_MS = 560
/** Sotto questa velocita', in pixel al millesimo, la cartina lasciata si ferma dov'e'. */
const SLANCIO_MINIMO = 0.12
const FRENATA_MS = 260
/**
 * I pixel veri per pixel della pagina: a cartina ferma quelli dello schermo,
 * mentre si muove meno, perché un disegno fatto a meta' di un gesto deve stare
 * in un fotogramma e lo si guarda per un attimo.
 */
const PUNTI_MASSIMI = 3
const PUNTI_SVELTI = 1.5

/** I colori del tema di adesso: un canvas non sa leggere `var()` ne' `light-dark()`. */
function leggiColori(nodo: HTMLElement): Colori {
  const spia = document.createElement('span')
  spia.style.display = 'none'
  nodo.append(spia)
  const stile = getComputedStyle(spia)
  const colori = {} as Colori
  for (const [nome, token] of Object.entries(TOKEN)) {
    spia.style.color = `var(${token})`
    colori[nome as keyof Colori] = stile.color
  }
  spia.remove()
  return colori
}

/** Quanto copre ogni stato sui mari: sotto si vede l'acqua. Zero, non si disegna. */
const COPRE_ACQUA: Record<StatoPosto, number> = {
  giusta: 0.85,
  scelta: 0.85,
  sbagliata: 0.75,
  accettata: 0.3,
  altro: 0.22,
  mostra: 0,
}

/** Lo stato che ha un foglio suo, perché si anima. */
const vivo = (s: StatoPosto) => s === 'giusta' || s === 'scelta'

/** Quel che si e' scelto e com'e' andata: un adesivo sulla carta, e non una tinta. */
const forte = (s: StatoPosto) => vivo(s) || s === 'sbagliata'

/** Sotto questi pixel un posto acceso ha anche un cerchio attorno: Malta, da lontano, e' un puntino. */
const PICCOLO = 16

/** L'isola piu' grande di una forma: e' quella che si vede. */
function principale(forma: FormaCartina): Anello | undefined {
  const lato = (a: Anello) => Math.max(a.x1 - a.x0, a.y1 - a.y0)
  return forma.anelli.reduce<Anello | undefined>((m, a) => (m && lato(m) >= lato(a) ? m : a), undefined)
}

function piccola(forma: FormaCartina, f: Foglio): boolean {
  // Tutte le isole insieme: l'Indonesia non ne ha una grande, ma si vede benissimo.
  const area = forma.anelli.reduce((s, a) => s + (a.x1 - a.x0) * (a.y1 - a.y0), 0)
  return Math.sqrt(area) * f.k < PICCOLO
}

function cerchia(g: Penna, forma: FormaCartina, f: Foglio, tinta: string, colori: Colori): void {
  const a = principale(forma)
  if (!a) return
  const t = tondi([{ x: (a.x0 + a.x1) / 2, y: (a.y0 + a.y1) / 2 }], 19, f)
  bordoAdesivo(g, t, 7, colori)
  g.strokeStyle = tinta
  g.lineWidth = 4
  g.stroke(t)
}

const facile = (t: number) => 1 - (1 - t) ** 3

const senzaMovimento = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

interface Fogli {
  carta: HTMLCanvasElement
  accesi: HTMLCanvasElement
  vivo: HTMLCanvasElement
  nomi: HTMLCanvasElement
}

export class Pittore {
  private contenuto: Contenuto | null = null
  private misura = { w: 0, h: 0 }
  private colori: Colori | null = null
  private carattere = 'sans-serif'

  /** La vista di adesso, e quella a cui sta andando se vola. */
  private attuale: Vista | null = null
  private volo: { da: Vista; a: Vista; inizio: number } | null = null
  /** Il pezzo di mondo che c'e' sull'immagine. */
  private foglio: Foglio | null = null
  /** La vista per cui l'immagine e' stata fatta. */
  private dipinta: Vista | null = null
  private carta: Carta | null = null
  /** Le terre dell'ultimo disegno, per tagliare i mari accesi lungo le coste: solo se servono. */
  private terre: Path2D | null = null
  private disposti: NomiDisposti = { forti: [], paesi: [] }
  private sfiorato: string | null = null

  private daRifare = { carta: true, accesi: true }
  private richiesta = 0
  private quiete: ReturnType<typeof setTimeout> | undefined
  /** Quale immagine nitida si aspetta: una arrivata dopo che qualcosa e' cambiato si butta. */
  private attesa = 0
  /** L'immagine svelta chiesta in anticipo: una per volta. */
  private inArrivo = false
  /** Quante volte ha disegnato la pagina: un'immagine chiesta prima e' vecchia. */
  private disegnate = 0
  /** Quanto corre la cartina, al millesimo: per sapere dove sara'. */
  private corsa = { t: 0, x: 0, y: 0, v: null as Vista | null }
  private smonta: Array<() => void> = []
  /** Dopo un trascinamento lasciato di slancio la cartina scorre ancora un po', in pixel al millesimo. */
  private slancio: { vx: number; vy: number; ultimo: number; limita: (v: Vista) => Vista } | null = null

  constructor(
    private readonly nodo: HTMLElement,
    private readonly fogli: Fogli,
    private readonly pillole: HTMLElement,
    private readonly p: Proiezione,
  ) {
    // I colori sono quelli del tema, che si cambia dal profilo o dal telefono.
    const tema = () => {
      this.colori = null
      this.segna(true)
    }
    const osserva = new MutationObserver(tema)
    osserva.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'style', 'class'] })
    const scuro = window.matchMedia('(prefers-color-scheme: dark)')
    scuro.addEventListener('change', tema)
    this.smonta = [() => osserva.disconnect(), () => scuro.removeEventListener('change', tema), apriNitida()]
  }

  chiudi(): void {
    cancelAnimationFrame(this.richiesta)
    // Nessun fotogramma piu', nemmeno per un'immagine che arriva adesso.
    this.richiesta = -1
    this.attesa += 1
    clearTimeout(this.quiete)
    for (const f of this.smonta) f()
    // Safari tiene la memoria di un canvas finché non lo si svuota.
    for (const c of Object.values(this.fogli)) c.width = c.height = 0
  }

  /** Dove si arriva: la vista di adesso, o la fine del volo in corso. */
  get meta(): Vista | null {
    return this.volo?.a ?? this.attuale
  }

  /** Quel che si vede adesso, anche a meta' di un volo: e' da qui che parte un gesto. */
  get vista(): Vista | null {
    return this.attuale
  }

  imposta(contenuto: Contenuto): void {
    const prima = this.contenuto
    this.contenuto = contenuto
    const { stati: _s, nomiForti: _f, nomiPaesi: _p, ...carta } = contenuto
    const campi = Object.keys(carta) as Array<keyof typeof carta>
    const cambiata = !prima || campi.some((c) => prima[c] !== contenuto[c])
    if (cambiata) this.carta = carta
    this.segna(cambiata)
    if (prima?.stati !== contenuto.stati) this.anima(prima?.stati, contenuto.stati)
  }

  ridimensiona(w: number, h: number): void {
    if (this.misura.w === w && this.misura.h === h) return
    this.misura = { w, h }
    this.segna(true)
  }

  /** Il mondo gira: di una vista si prende il giro piu' vicino a dove si e', cosi' ci si va per la via corta. */
  vai(vista: Vista, volando = false): void {
    clearTimeout(this.quiete)
    this.slancio = null
    const centro = (n: Vista) => (this.misura.w / 2 - n.x) / n.k
    const giri = this.attuale ? Math.round((centro(this.attuale) - centro(vista)) / GIRO) : 0
    const v = giri === 0 ? vista : { ...vista, x: vista.x - giri * GIRO * vista.k }
    this.volo =
      volando && this.attuale && !senzaMovimento() ? { da: this.attuale, a: v, inizio: performance.now() } : null
    if (!this.volo) this.attuale = v
    this.chiedi()
  }

  /** Il dito ha lasciato la cartina mentre la spingeva: va avanti da sola e rallenta. */
  lancia(vx: number, vy: number, limita: (v: Vista) => Vista): void {
    if (senzaMovimento() || Math.hypot(vx, vy) < SLANCIO_MINIMO) return
    this.slancio = { vx, vy, ultimo: performance.now(), limita }
    this.chiedi()
  }

  /** Il posto sotto il mouse. */
  sfiora(id: string | null): void {
    if (this.sfiorato === id) return
    this.sfiorato = id
    this.segna(false)
  }

  private segna(carta: boolean): void {
    this.daRifare.accesi = true
    if (carta) this.daRifare.carta = true
    this.chiedi()
  }

  private chiedi(): void {
    this.richiesta ||= requestAnimationFrame(this.fotogramma)
  }

  private readonly fotogramma = (): void => {
    this.richiesta = 0
    const { volo } = this
    if (volo) {
      const t = Math.min(1, (performance.now() - volo.inizio) / DURATA_VOLO_MS)
      const f = facile(t)
      const fra = (a: number, b: number) => a + (b - a) * f
      this.attuale = t < 1 ? { k: fra(volo.da.k, volo.a.k), x: fra(volo.da.x, volo.a.x), y: fra(volo.da.y, volo.a.y) } : volo.a
      if (t < 1) this.chiedi()
      else this.volo = null
    }
    const { slancio } = this
    if (slancio && this.attuale) {
      const adesso = performance.now()
      const dt = Math.min(50, adesso - slancio.ultimo)
      const { k, x, y } = this.attuale
      this.attuale = slancio.limita({ k, x: x + slancio.vx * dt, y: y + slancio.vy * dt })
      const frena = Math.exp(-dt / FRENATA_MS)
      this.slancio = { ...slancio, vx: slancio.vx * frena, vy: slancio.vy * frena, ultimo: adesso }
      if (Math.hypot(this.slancio.vx, this.slancio.vy) < SLANCIO_MINIMO / 4) this.slancio = null
      else this.chiedi()
    }
    const v = this.attuale
    if (!v || !this.contenuto || this.misura.w === 0 || this.misura.h === 0) return

    const nuova = this.daRifare.carta
    this.misuraCorsa(v)
    if (nuova || !this.foglio || (!this.basta(v) && !disegnaDaParte())) this.disegna(v)
    else {
      if (this.daRifare.accesi) this.disegnaAccesi()
      if (disegnaDaParte() && !this.inArrivo && !(this.basta(v) && this.basta(this.fraPoco(v)))) void this.anticipa(v)
    }
    this.sposta(v)

    clearTimeout(this.quiete)
    if (!this.volo && !this.slancio && !this.nitida(v)) this.quiete = setTimeout(() => void this.rifinisci(v), nuova ? 0 : FERMA_MS)
  }

  private misuraCorsa(v: Vista): void {
    const { corsa } = this
    const adesso = performance.now()
    const dt = adesso - corsa.t
    const ferma = !corsa.v || dt > 100 || dt <= 0
    this.corsa = { t: adesso, v, x: ferma ? 0 : (v.x - corsa.v!.x) / dt, y: ferma ? 0 : (v.y - corsa.v!.y) / dt }
    // Con lo zoom si muove tutto: conta la scala, e non da che parte si va.
    if (corsa.v && corsa.v.k !== v.k) this.corsa.x = this.corsa.y = 0
  }

  /** Dove sara' la cartina quando arriva un'immagine chiesta adesso; mai oltre quel che un'immagine copre. */
  private fraPoco(v: Vista): Vista {
    const { bx, by } = this.sporge()
    const passo = (vel: number, b: number) => Math.max(-b * 0.8, Math.min(b * 0.8, vel * ANTICIPO_MS))
    return { k: v.k, x: v.x + passo(this.corsa.x, bx), y: v.y + passo(this.corsa.y, by) }
  }

  /** Chiede al worker l'immagine dopo, che sporge di piu' dalla parte dove si va. */
  private async anticipa(v: Vista): Promise<void> {
    const { carta, colori, disegnate } = this
    if (!carta || !colori) return
    this.inArrivo = true
    const poi = this.fraPoco(v)
    // A meta' strada: davanti resta posto, e quel che si vede adesso ci sta ancora.
    const foglio = this.foglioPer({ k: v.k, x: (v.x + poi.x) / 2, y: (v.y + poi.y) / 2 }, true)
    const immagine = await disegnaNitida(carta, foglio, colori)
    this.inArrivo = false
    if (!immagine || this.richiesta < 0 || disegnate !== this.disegnate || carta !== this.carta || colori !== this.colori) {
      immagine?.close()
      if (this.richiesta >= 0) this.chiedi()
      return
    }
    // Quella nitida puo' essere gia' arrivata: se basta, e' meglio lei.
    if (this.foglio && !this.foglio.svelto && this.attuale && this.basta(this.attuale)) {
      immagine.close()
      return
    }
    this.posa(immagine, foglio, v)
    if (!this.basta(this.attuale!)) this.chiedi()
  }

  /** Un'immagine del worker al posto di quella di adesso. */
  private posa(immagine: ImageBitmap, foglio: Foglio, v: Vista): void {
    this.foglio = foglio
    this.dipinta = v
    const g = this.prepara(this.fogli.carta)
    if (g) {
      g.setTransform(1, 0, 0, 1, 0, 0)
      g.drawImage(immagine, 0, 0)
    }
    immagine.close()
    this.disegnaAccesi()
    this.sposta(this.attuale!)
  }

  /** L'immagine e' quella di questa vista, con tutti i pixel dello schermo. */
  private nitida(v: Vista): boolean {
    const { dipinta: d, foglio } = this
    return !!foglio && !foglio.svelto && !!d && d.k === v.k && d.x === v.x && d.y === v.y
  }

  /** Chiede l'immagine nitida della vista su cui ci si e' fermati, e la posa quando arriva. */
  private async rifinisci(v: Vista): Promise<void> {
    if (!this.carta || !this.colori) return
    this.attesa += 1
    const mia = this.attesa
    const foglio = this.foglioPer(v, false)
    const immagine = await disegnaNitida(this.carta, foglio, this.colori)
    // Nel frattempo e' cambiata la carta, o la cartina e' andata altrove: di questa non ci si fa piu' niente.
    if (mia !== this.attesa || !this.attuale || !this.basta(this.attuale, foglio)) {
      immagine?.close()
      return
    }
    if (immagine) {
      this.posa(immagine, foglio, v)
      return
    }
    this.foglio = foglio
    this.dipinta = v
    const g = this.prepara(this.fogli.carta)
    if (g) disegnaCarta(g, this.carta, foglio, this.colori)
    this.disegnaAccesi()
    this.sposta(this.attuale)
  }

  /** L'immagine copre ancora tutto quel che si vede, senza essere stirata troppo. */
  private basta(v: Vista, f = this.foglio): boolean {
    if (!f) return false
    const s = v.k / f.k
    if (s > INGRANDITA || s < 1 / INGRANDITA) return false
    const { p, misura } = this
    const copre = (da: number, a: number, o: number, schermo: number, of: number, largo: number) => {
      // Il tratto che si vede, in coordinate della cartina; sopra e sotto il mondo non c'e' niente da coprire.
      const primo = Math.max(da, -o / v.k)
      const ultimo = Math.min(a, (schermo - o) / v.k)
      return primo >= ultimo || (primo * f.k + of >= -0.5 && ultimo * f.k + of <= largo + 0.5)
    }
    return copre(-Infinity, Infinity, v.x, misura.w, f.x, f.w) && copre(p.alto, p.basso, v.y, misura.h, f.y, f.h)
  }

  /** Mette l'immagine e le pillole dove le vuole la vista: solo trasformazioni. */
  private sposta(v: Vista): void {
    const f = this.foglio
    if (!f) return
    const s = v.k / f.k
    const dove = `translate(${v.x - f.x * s}px, ${v.y - f.y * s}px) scale(${s})`
    for (const c of Object.values(this.fogli)) c.style.transform = dove
    const nodi = this.pillole.children
    this.contenuto!.nomiForti.forEach((n, i) => {
      const nodo = nodi[i] as HTMLElement | undefined
      if (!nodo) return
      const dove = this.disposti.forti[i]
      nodo.style.visibility = dove ? '' : 'hidden'
      if (!dove) return
      const [dx, dy] = dove
      // Il posto c'e' a ogni giro del mondo, il suo nome una volta: dove e' piu' vicino al centro.
      const x = n.xy[0] * v.k + v.x
      const giro = GIRO * v.k * Math.round((x - this.misura.w / 2) / (GIRO * v.k))
      nodo.style.transform = `translate(${x - giro + dx}px, ${n.xy[1] * v.k + v.y + dy}px) translate(-50%, -50%)`
    })
  }

  /* ── Il disegno ── */

  private sporge(): { bx: number; by: number } {
    const quanto = (l: number) => Math.round(Math.min(SPORGE_MASSIMO, l * SPORGE))
    return { bx: quanto(this.misura.w), by: quanto(this.misura.h) }
  }

  /** Il foglio di una vista: lo schermo, e quel che sporge tutto attorno. */
  private foglioPer(v: Vista, svelto: boolean): Foglio {
    const { w, h } = this.misura
    const { bx, by } = this.sporge()
    const schermo = Math.min(PUNTI_MASSIMI, window.devicePixelRatio || 1)
    const punti = svelto ? Math.min(PUNTI_SVELTI, schermo) : schermo
    return { k: v.k, x: v.x + bx, y: v.y + by, w: w + 2 * bx, h: h + 2 * by, punti, svelto }
  }

  /** Un canvas pulito, della misura del foglio di adesso. */
  private prepara(c: HTMLCanvasElement): CanvasRenderingContext2D | null {
    const f = this.foglio!
    const g = c.getContext('2d')
    if (!g) return null
    const [w, h] = pixelDi(f)
    if (c.width !== w || c.height !== h) {
      c.width = w
      c.height = h
      c.style.width = `${w / f.punti}px`
      c.style.height = `${h / f.punti}px`
    }
    pulisci(g, f)
    return g
  }

  /** Il disegno svelto fatto dalla pagina: il primo, a carta cambiata, o dove il worker non sa disegnare. */
  private disegna(v: Vista): void {
    if (!this.colori) {
      this.colori = leggiColori(this.nodo)
      this.carattere = getComputedStyle(this.nodo).fontFamily
    }
    this.attesa += 1
    this.disegnate += 1
    this.foglio = this.foglioPer(v, true)
    this.dipinta = v
    const g = this.prepara(this.fogli.carta)
    if (g && this.carta) disegnaCarta(g, this.carta, this.foglio, this.colori)
    this.disegnaAccesi()
    this.daRifare.carta = false
  }

  /** Un foglio di sopra: se non ha niente da mostrare non c'e'. */
  private sopra(quale: 'accesi' | 'vivo' | 'nomi', serve: boolean): CanvasRenderingContext2D | null {
    const c = this.fogli[quale]
    c.style.display = serve ? '' : 'none'
    return serve ? this.prepara(c) : null
  }

  /** I fogli di sopra: quel che e' acceso, e i nomi dei paesi. */
  private disegnaAccesi(): void {
    this.daRifare.accesi = false
    this.terre = null
    const c = this.contenuto!
    const f = this.foglio!
    const colori = this.colori!
    this.disposti = disponi(c.nomiForti, c.nomiPaesi, f.k)
    const stati = [...c.stati]
    const vivi = stati.filter(([, s]) => vivo(s))
    const altri = stati.filter(([, s]) => !vivo(s))
    const sfiorato = this.sfiorato && !c.stati.has(this.sfiorato) ? this.sfiorato : null

    const accesi = this.sopra('accesi', altri.length > 0 || !!sfiorato)
    if (accesi) this.accendi(accesi, altri, sfiorato)
    const animato = this.sopra('vivo', vivi.length > 0)
    if (animato) this.accendi(animato, vivi)

    // I nomi dei paesi di contorno: scritti sulla carta, con un alone del colore della terra.
    const g = this.sopra('nomi', this.disposti.paesi.length > 0)
    if (!g) return
    g.font = `800 10px ${this.carattere}`
    g.textAlign = 'center'
    g.textBaseline = 'middle'
    g.lineJoin = 'round'
    g.lineWidth = 2.5
    g.strokeStyle = colori.alone
    g.fillStyle = colori.nome
    for (const n of this.disposti.paesi) {
      const y = n.xy[1] * f.k + f.y
      if (y < -20 || y > f.h + 20) continue
      for (const giro of giriSul(f, n.xy[0], n.xy[0], 120)) {
        const x = (n.xy[0] + giro) * f.k + f.x
        g.strokeText(n.testo, x, y)
        g.fillText(n.testo, x, y)
      }
    }
  }

  /** Disegna i posti accesi sul loro foglio: i mari per primi, tagliati lungo le coste, poi il resto come sulla carta. */
  private accendi(
    g: CanvasRenderingContext2D,
    stati: ReadonlyArray<readonly [string, StatoPosto]>,
    sfiorato: string | null = null,
  ): void {
    const c = this.contenuto!
    const f = this.foglio!
    const colori = this.colori!
    const colore = (s: StatoPosto) =>
      s === 'giusta' || s === 'accettata' ? colori.giusta : s === 'sbagliata' ? colori.sbagliata : colori.scelta
    const trova = (forme: readonly FormaCartina[], id: string) => forme.find((x) => x.id === id)
    const campisci = (forma: FormaCartina, tinta: string, quanto: number) => {
      const t = insieme([forma], f)
      g.globalAlpha = quanto
      g.fillStyle = tinta
      g.fill(t)
      g.globalAlpha = 1
      return t
    }

    let mari = 0
    const mare = (id: string, tinta: string, quanto: number, adesivo = false) => {
      const forma = quanto > 0 && trova(c.acque, id)
      if (!forma) return
      if (adesivo) {
        // Il bordo resta fuori dal mare: dentro si vede l'acqua sotto il colore.
        const t = insieme([forma], f)
        bordoAdesivo(g, t, 5, colori)
        g.globalCompositeOperation = 'destination-out'
        g.fill(t)
        g.globalCompositeOperation = 'source-over'
      }
      campisci(forma, tinta, quanto)
      mari += 1
    }
    for (const [id, s] of stati) mare(id, colore(s), COPRE_ACQUA[s], forte(s))
    if (sfiorato) mare(sfiorato, colori.scelta, 0.24)
    if (mari > 0) {
      g.globalCompositeOperation = 'destination-out'
      g.fillStyle = '#000'
      this.terre ??= insieme(c.paesi, f)
      g.fill(this.terre)
      g.globalCompositeOperation = 'source-over'
    }

    g.lineJoin = 'round'
    for (const [id, s] of stati) {
      const forma = s !== 'accettata' && trova(c.paesi, id)
      if (!forma) continue
      const t = insieme([forma], f)
      if (forte(s)) {
        if (piccola(forma, f)) cerchia(g, forma, f, colore(s), colori)
        bordoAdesivo(g, t, 5, colori)
      } else {
        g.strokeStyle = colori.scelta
        g.lineWidth = 3
        g.stroke(t)
      }
      // Il colore va sopra il contorno, che resta fuori: dentro passerebbe anche dove il 180 taglia la Russia.
      g.fillStyle = forte(s) ? colore(s) : colori.contorno
      g.fill(t)
    }
    if (sfiorato) {
      const forma = trova(c.paesi, sfiorato)
      if (forma) campisci(forma, colori.scelta, 0.28)
    }

    for (const [id, s] of stati) {
      if (s === 'mostra' || s === 'accettata') continue
      const forma = trova(c.laghi, id)
      if (!forma) continue
      const t = insieme([forma], f)
      if (forte(s)) {
        if (piccola(forma, f)) cerchia(g, forma, f, colore(s), colori)
        bordoAdesivo(g, t, 5, colori)
        campisci(forma, colore(s), 1)
      }
      g.strokeStyle = colore(s)
      g.lineWidth = 1.4
      g.stroke(t)
    }
    g.lineCap = 'round'
    for (const [id, s] of stati) {
      if (s === 'mostra' || s === 'accettata') continue
      const forma = trova(c.fiumi, id)
      if (!forma) continue
      const t = insieme([forma], f)
      if (forte(s)) bordoAdesivo(g, t, 7.5, colori)
      g.strokeStyle = colore(s)
      g.lineWidth = s === 'altro' ? 3 : 4.5
      g.stroke(t)
    }
    for (const [id, s] of stati) {
      const q = c.pallini.filter((x) => x.id === id)
      if (q.length === 0) continue
      const raggio = forte(s) ? 6.5 : 4.5
      g.fillStyle = colori.filo
      g.fill(tondi(q, raggio + 4, f))
      g.fillStyle = colori.bordo
      g.fill(tondi(q, raggio + 2.25, f))
      g.fillStyle = s === 'accettata' ? colori.pallino : colore(s)
      g.fill(tondi(q, raggio, f))
    }
  }

  /** Il posto scelto salta fuori, quello giusto lampeggia due volte: solo l'opacita' del loro foglio. */
  private anima(prima: ReadonlyMap<string, StatoPosto> | undefined, dopo: ReadonlyMap<string, StatoPosto>): void {
    const firma = (m?: ReadonlyMap<string, StatoPosto>) =>
      [...(m ?? [])].filter(([, s]) => vivo(s)).map(([id, s]) => `${s} ${id}`).join()
    const nuova = firma(dopo)
    if (!nuova || nuova === firma(prima) || senzaMovimento()) return
    const foglio = this.fogli.vivo
    for (const a of foglio.getAnimations()) a.cancel()
    if (nuova.startsWith('scelta')) foglio.animate([{ opacity: 0.4 }, { opacity: 1 }], { duration: 300, easing: 'ease-out' })
    else foglio.animate([{ opacity: 1 }, { opacity: 0.45 }, { opacity: 1 }], { duration: 900, iterations: 2, easing: 'ease-out' })
  }
}
