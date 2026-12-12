export function HomeCopy({ settings, preview = false }) {
  const Heading = preview ? 'h2' : 'h1'
  const { hero_eyebrow: eyebrow, hero_headline: headline, hero_highlight: ending, hero_intro: intro } = settings
  const highlight = ending && headline?.endsWith(ending)
  const prefix = highlight ? headline.slice(0, -ending.length) : headline
  return <>
    {eyebrow && <p className="eyebrow">{eyebrow}</p>}
    {headline && <Heading id={preview ? undefined : 'hero-title'}>{prefix?.trimEnd()}{highlight && <>
      {prefix && /\s$/.test(prefix) && <><br className="desktop-break" />{' '}</>}
      <span>{ending}</span>
    </>}</Heading>}
    {intro && <p>{intro}</p>}
  </>
}
