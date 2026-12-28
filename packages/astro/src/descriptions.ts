/**
 * One- or two-sentence notes for every body in `BODIES`.
 * Condensed from the matching Grokipedia article. Pages and wording are credited in CREDITS.md.
 */
export const BODY_DESCRIPTIONS = {
  sun: "A G2V yellow dwarf of mostly hydrogen and helium, fusing hydrogen in a core near 15 million °C. It holds more than 99.8% of the Solar System's mass and is expected to swell into a red giant in about five billion years.",
  mercury:
    "The smallest planet, orbiting in 88 days, with a cratered surface and cliffs up to 3 km high. A metallic core fills about 85% of its radius, and the surface swings from about 430°C by day to -180°C at night.",
  venus:
    "A rocky near-twin of Earth, wrapped in carbon dioxide and sulfuric-acid clouds that heat the surface to about 475°C. It spins backward, taking about 243 Earth days to rotate once, longer than its 225-day year.",
  earth:
    "A rocky world with oceans over about 71% of its surface and air that is roughly 78% nitrogen and 21% oxygen. Plate tectonics, liquid water, and a magnetic shield make it the only planet known to host life.",
  mars: "The red planet, colored by iron oxide, under a thin carbon-dioxide atmosphere. Olympus Mons, the Solar System's tallest volcano, rises there, and temperatures run from about 21°C at the summer equator to -153°C at the poles.",
  jupiter:
    "The largest planet, a gas giant of about 318 Earth masses with no solid surface and a hydrogen-helium atmosphere. The Great Red Spot, a storm bigger than Earth, has been watched since the 19th century.",
  saturn:
    "A hydrogen-helium giant circled by bright rings of ice and rock, and the least dense planet, lighter than liquid water. A day lasts about 10.7 hours, and winds reach about 1,800 km/h.",
  uranus:
    "An ice giant tipped on its side at 97.77°, so each pole spends 42 years in daylight and 42 in darkness. Methane tints the atmosphere blue-green above ices of water, ammonia, and methane.",
  neptune:
    "The farthest planet, an ice giant found in 1846 from a position predicted by mathematics, colored blue by atmospheric methane. Its winds are the fastest in the Solar System, up to about 2,000 km/h.",
  moon: "Earth's only natural satellite, tidally locked so nearly the same face always points home. It formed about 4.5 billion years ago from debris thrown off in a giant impact.",
  earth_l5:
    "The trailing Earth-Moon Lagrange point, 60° behind the Moon, where the gravities of Earth and the Moon balance the centrifugal force of their shared orbit. L5 is stable for that mass ratio, and faint Kordylewski dust clouds have been reported there.",
  phobos:
    "Mars's larger, inner moon, a dark potato that orbits in 7 hours 39 minutes and so rises in the west. Stickney crater, 9.7 km across, spans nearly half its diameter, and tides are slowly drawing it inward.",
  deimos:
    "Mars's smaller, outer moon, a porous body about 15 by 12 by 11 km that circles the planet in 30.3 hours. A density near 1.5 g/cm3 fits a rubble pile of dark, primitive material.",
  io: "Jupiter's innermost Galilean moon and the most volcanically active body known, paved in sulfur and silicate lava. Tidal flexing drives plumes that can rise about 500 km and erase impact craters.",
  europa:
    "An ice-covered moon of Jupiter whose scarce craters imply a surface only 40 to 90 million years old. A global salty ocean is thought to lie under an ice shell about 16 to 24 km thick.",
  ganymede:
    "The largest moon in the Solar System, bigger than Mercury, and the only moon known to generate its own magnetic field. Rock and water ice in roughly equal shares surround a metallic core.",
  callisto:
    "Jupiter's outermost large moon, with the oldest and most heavily cratered surface in the Solar System. It is a quiet mix of rock and water ice, nearly as wide as Mercury, with little later resurfacing.",
  titan:
    "Saturn's largest moon, and the only moon with a thick atmosphere, mostly nitrogen, at about 1.5 times Earth's surface pressure. Methane rain feeds rivers, lakes, and seas of liquid hydrocarbons under an orange haze.",
  enceladus:
    "A bright icy moon of Saturn whose south-polar tiger stripes spray water, ice, and organics into the E ring. Cassini traced those plumes to a salty ocean under the ice.",
  rhea: "Saturn's second-largest moon, an ancient mix of about three-quarters water ice and one-quarter rock. Heavy cratering and wispy fractures mark a surface that has been quiet for about four billion years.",
  iapetus:
    "Saturn's distant two-tone moon: the leading face is nearly charcoal-dark, and the trailing face is bright ice. A density near 1.09 g/cm3 and a walnut-like shape set it apart from the other major moons.",
  titania:
    "Uranus's largest moon, a gray blend of water ice and rock found by William Herschel in 1787. Voyager 2 mapped fault valleys that run as long as 1,600 km across its cratered face.",
  oberon:
    "The outermost large moon of Uranus, named for Shakespeare's fairy king and built of roughly equal ice and rock. Voyager 2's 1986 flyby showed an ancient, heavily cratered surface about 3 to 4 billion years old.",
  triton:
    "Neptune's largest moon, and the only large moon that orbits backward, likely a captured Kuiper-belt object. Nitrogen ice covers cryovolcanic plains at about -235°C.",
  bennu:
    "A carbon-rich near-Earth asteroid about 490 m across, shaped like a spinning top and strewn with boulders. OSIRIS-REx samples point to fragments of a larger parent body from the main belt.",
  eros: "A stony near-Earth asteroid, the first of that kind found, peanut-shaped and about 34 by 13 by 13 km. It stays outside Earth's orbit but can pass within about 22 million km.",
  didymos:
    "A fast-spinning S-type binary near-Earth asteroid about 780 m across, shaped like a spinning top with a bright equatorial ridge. Its moonlet Dimorphos was struck by NASA's DART impact and later mapped by ESA's Hera mission.",
  dimorphos:
    "Didymos's moonlet, a grey rubble pile about 160 m across that circles the primary in about eleven hours. NASA's DART impact flattened one face, and ESA's Hera mission characterized the reshaped body.",
  ceres:
    "The largest body in the asteroid belt and the only inner dwarf planet, holding about a third of the belt's mass. Giuseppe Piazzi found it in 1801, and the IAU classed it a dwarf planet in 2006.",
  vesta:
    "A surviving protoplanet and the second-most massive body in the main belt, with a basaltic crust, a silicate mantle, and a small metal core. It accounts for about 9% of the belt's mass.",
  pallas:
    "The second asteroid discovered and the largest known B-type, about 513 km across. Its orbit is tilted about 34.8°, steep enough to keep it somewhat apart from the rest of the belt.",
  psyche:
    "A metal-rich M-type asteroid about 226 km across, with iron and nickel making up roughly 30% to 60% of its volume. It may be the exposed core of a protoplanet stripped early in the Solar System.",
  hektor:
    "The largest known Jupiter Trojan, a reddish D-type body about 250 km across that shares Jupiter's orbit at the L4 point. Its bilobed shape looks like two pieces that merged into a contact binary.",
  chariklo:
    "The largest known centaur, an icy body about 250 km across on a path from just beyond Saturn toward Uranus. Two narrow rings of water ice circle it, about 391 km and 405 km from its center.",
  pluto:
    "A Kuiper-belt dwarf planet found by Clyde Tombaugh in 1930 and reclassified in 2006 because it has not cleared its neighborhood. It averages about 39 AU from the Sun.",
  eris: "The most massive known dwarf planet, slightly smaller than Pluto but about 27% heavier, on a path from about 38.7 to 97.6 AU. Its 2005 discovery helped prompt the vote that made Pluto a dwarf planet.",
} as const;

export function descriptionFor(id: string): string {
  if (!Object.prototype.hasOwnProperty.call(BODY_DESCRIPTIONS, id)) {
    throw new Error(`No educational description for body "${id}".`);
  }
  return BODY_DESCRIPTIONS[id as keyof typeof BODY_DESCRIPTIONS];
}

/** Article pages fetched for the notes above. Same URLs as CREDITS.md. */
export const GROKIPEDIA_URLS = {
  sun: "https://grokipedia.com/page/Sun",
  mercury: "https://grokipedia.com/page/Mercury_(planet)",
  venus: "https://grokipedia.com/page/Venus",
  earth: "https://grokipedia.com/page/Earth",
  mars: "https://grokipedia.com/page/Mars",
  jupiter: "https://grokipedia.com/page/Jupiter",
  saturn: "https://grokipedia.com/page/Saturn",
  uranus: "https://grokipedia.com/page/Uranus",
  neptune: "https://grokipedia.com/page/Neptune",
  moon: "https://grokipedia.com/page/Moon",
  earth_l5: "https://grokipedia.com/page/Lagrange_point",
  phobos: "https://grokipedia.com/page/Phobos_(moon)",
  deimos: "https://grokipedia.com/page/Deimos_(moon)",
  io: "https://grokipedia.com/page/Io_(moon)",
  europa: "https://grokipedia.com/page/Europa_(moon)",
  ganymede: "https://grokipedia.com/page/Ganymede_(moon)",
  callisto: "https://grokipedia.com/page/Callisto_(moon)",
  titan: "https://grokipedia.com/page/Titan_(moon)",
  enceladus: "https://grokipedia.com/page/Enceladus",
  rhea: "https://grokipedia.com/page/Rhea_(moon)",
  iapetus: "https://grokipedia.com/page/Iapetus_(moon)",
  titania: "https://grokipedia.com/page/Titania_(moon)",
  oberon: "https://grokipedia.com/page/Oberon_(moon)",
  triton: "https://grokipedia.com/page/Triton_(moon)",
  bennu: "https://grokipedia.com/page/101955_Bennu",
  eros: "https://grokipedia.com/page/433_Eros",
  didymos: "https://grokipedia.com/page/65803_Didymos",
  dimorphos: "https://grokipedia.com/page/Dimorphos",
  ceres: "https://grokipedia.com/page/Ceres_(dwarf_planet)",
  vesta: "https://grokipedia.com/page/4_Vesta",
  pallas: "https://grokipedia.com/page/2_Pallas",
  psyche: "https://grokipedia.com/page/16_Psyche",
  hektor: "https://grokipedia.com/page/624_Hektor",
  chariklo: "https://grokipedia.com/page/10199_Chariklo",
  pluto: "https://grokipedia.com/page/Pluto",
  eris: "https://grokipedia.com/page/Eris_(dwarf_planet)",
} as const;

export function grokipediaUrlFor(id: string): string {
  if (!Object.prototype.hasOwnProperty.call(GROKIPEDIA_URLS, id)) {
    throw new Error(`No Grokipedia article for body "${id}".`);
  }
  return GROKIPEDIA_URLS[id as keyof typeof GROKIPEDIA_URLS];
}
