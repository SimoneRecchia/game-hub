import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const fogli = readdirSync('src', { recursive: true, encoding: 'utf8' })
  .filter((f) => f.endsWith('.css'))
  .map((f) => ({ f, css: readFileSync(join('src', f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '') }))

/** Le teste delle regole, ognuna con quelle che la contengono. */
function* teste(css: string): Generator<string[]> {
  const pila: string[] = []
  let da = 0
  for (let i = 0; i < css.length; i += 1) {
    if (css[i] === '{') {
      pila.push(css.slice(da, i).trim())
      yield [...pila]
    } else if (css[i] === '}') pila.pop()
    else if (css[i] !== ';') continue
    da = i + 1
  }
}

const cerca = (male: (testa: string, attorno: string[]) => boolean) =>
  fogli.flatMap(({ f, css }) =>
    [...teste(css)].filter((t) => male(t.at(-1)!, t.slice(0, -1))).map((t) => `${f}: ${t.at(-1)}`),
  )

describe('la risposta dei tasti nei fogli di stile', () => {
  it('la pressione e’ `[data-premuto]`: `:active` sul telefono arriva tardi, e resta acceso scorrendo', () => {
    expect(cerca((t) => /:active\b/.test(t))).toEqual([])
  })

  it('`:hover` vale solo dove c’e’ un puntatore: sul telefono resta acceso dopo il tocco', () => {
    expect(cerca((t, attorno) => t.includes(':hover') && !attorno.some((a) => /hover:\s*hover/.test(a)))).toEqual([])
  })
})
