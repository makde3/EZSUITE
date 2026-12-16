import { NextResponse } from 'next/server'

export async function POST(request: Request) {
  const body = (await request.json()) as { draft?: string; tone?: string }
  const draft = body.draft?.trim() ?? ''
  if (!draft) return NextResponse.json({ error: 'Compte-rendu vide.' }, { status: 400 })

  const key = process.env.MISTRAL_API_KEY
  if (!key) return NextResponse.json({ text: draft, source: 'local' })

  const response = await fetch('https://api.mistral.ai/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: 'mistral-small-latest',
      temperature: 0.2,
      messages: [
        {
          role: 'system',
          content:
            'Tu rédiges un point de performance de centre de contacts en français. Tu conserves les chiffres fournis, sans en inventer. Structure : L’essentiel, À traiter, Points forts.',
        },
        {
          role: 'user',
          content: `Ton : ${body.tone === 'direction' ? 'note de direction, phrases complètes' : 'synthèse terrain, phrases courtes'}.\n\n${draft}`,
        },
      ],
    }),
  })

  if (!response.ok) return NextResponse.json({ text: draft, source: 'local' })
  const payload = (await response.json()) as { choices?: { message?: { content?: string } }[] }
  const text = payload.choices?.[0]?.message?.content?.trim() || draft
  return NextResponse.json({ text, source: 'mistral' })
}
