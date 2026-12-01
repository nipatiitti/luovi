import type { AuthoredShip } from '@luovi/core'

// The drawings, rules, certificates and guides the H-boat is read from, as the owner's H-boat model lists them
// (data/sources.json there). The class plans and rules are the International H-Boat Class Association's and are not
// republished; each is named by its address and the sha256 of the file as retrieved on 2026-10-20.

export const sources: AuthoredShip['sources'] = [
  {
    id: 'A.1.1',
    title: 'H-boat class plan A.1.1, lines drawing: half-breadth plan and profile (scan stored rotated and mirrored)',
    url: 'https://h-boat.org/files/data/documents-rules/drawings/A-1-1-Lines-drawing.pdf',
    sha256: 'd250c90c0100516004c3adb046b9a7a1b2b79eeb648ffb7039a5a2da3273074a',
  },
  {
    id: 'A.1.2',
    title:
      'H-boat class plan A.1.2, sectional drawing 1:5 with the table of offsets (signed 12.8.1974 EB) and body plan',
    url: 'https://h-boat.org/files/data/documents-rules/drawings/A-1-2-Sectional-drawing.pdf',
    sha256: '15d664c2534dc91e941a0d2c64592a01e1bce648c050bb31d35f2efdddcdba05',
  },
  {
    id: 'A.1.3',
    title: 'H-boat class plan A.1.3, keel 1:5: sections in per cent of chord, template, weight 725 +/- 10 kg',
    url: 'https://h-boat.org/files/data/documents-rules/drawings/A-1-3-Keel.pdf',
    sha256: 'f0cab6914bca27752eccf182867d355905c20078309dea9270bca4552d3259af',
  },
  {
    id: 'A.2.1',
    title: 'H-boat class plan A.2.1, general arrangement 1:10: profile and deck plan',
    url: 'https://h-boat.org/files/data/documents-rules/drawings/A-2-1-General-arrangement.pdf',
    sha256: 'f68bcadc3bf1e3511f4d80f13f6b40862d1fe8f720efda0a299140cf28ba66b6',
  },
  {
    id: 'A.3.1',
    title: 'H-boat class plan A.3.1, lamination drawing',
    url: 'https://h-boat.org/files/data/documents-rules/drawings/A-3-1-Lamination-drawing.pdf',
    sha256: '785fed7eed306adbd2ab71366f5887b6149e1fa07a4e0c61e646305071c9d3c6',
  },
  {
    id: 'A.3.2',
    title: 'H-boat class plan A.3.2, spars: mast, boom, spinnaker boom',
    url: 'https://h-boat.org/files/data/documents-rules/drawings/A-3-2-Spars.pdf',
    sha256: '5189195d94e5208724367900e179503616a075e161b2960cb91abe5c69940669',
  },
  {
    id: 'A.3.3',
    title: 'H-boat class plan A.3.3, rudder 1:2 and 1:1 details',
    url: 'https://h-boat.org/files/data/documents-rules/drawings/A-3-3-Rudder.pdf',
    sha256: 'f02ed785b1d4f99e95d002d310f05419de5e60d70b286e20dc11c9ab23432666',
  },
  {
    id: 'A.3.4',
    title: 'H-boat class plan A.3.4, details',
    url: 'https://h-boat.org/files/data/documents-rules/drawings/A-3-4-Details.pdf',
    sha256: '020e0e0f13edd49e024baa91540792a596ad43ed1ea05e2c41cbd67c263b00e8',
  },
  {
    id: 'A.3.5',
    title: 'H-boat class plan A.3.5, alternative main bulkhead',
    url: 'https://h-boat.org/files/data/documents-rules/drawings/A-3-5-Alternative-main-bulkhead.pdf',
    sha256: '761c965d529d00fa49f9c7f63dfb21c9ce764ee5d0ca10d6c6691298705ffdbb',
  },
  {
    id: 'A.4.1',
    title: 'H-boat class plan A.4.1, sail plan (scan stored mirrored top to bottom)',
    url: 'https://h-boat.org/files/data/documents-rules/drawings/A-4-1-Sail-Plan.pdf',
    sha256: '73ae2f82cef96782de34cb09f53d73b9c1dc5a40013f74267ec740cd14ab7648',
  },
  {
    id: 'A.5.1',
    title: 'H-boat class plan A.5.1, measurement plan: templates, datums, mast marks, forestay, length overall',
    url: 'https://h-boat.org/files/data/documents-rules/drawings/A-5-1-Measurement-Plan.pdf',
    sha256: '0c96bec3d6ad272f1c0fad9cf8957b3d4415ae7501275b8239c5423882415c27',
  },
  {
    id: 'CR2022',
    title: 'International H-Boat Class Rules, effective 2022-08-17',
    url: 'https://h-boat.org/files/data/documents-rules/hbt_cr_20220805.pdf',
    sha256: '192333a93603b249fead4974c0bcadb9dd687f1e08dc8b33bed0ea004ee7cd8b',
  },
  {
    id: 'CR2007',
    title: 'H-boat class rules 2007 (FFVoile copy)',
    url: 'https://umbraco.ffvoile.fr/media/ou4b0ab2/hboat-2007-gbr.pdf',
    sha256: '4e5c4d4d89c746c405fe45afb0d28a0b64512ed1511df8ea2f79eb73b11aa034',
  },
  {
    id: 'ORC2020',
    title: 'ORC Club One Design certificate, H-boat, 2020 (No 21590)',
    url: 'https://data.orc.org/public/od/2020/hboat.od.pdf',
    sha256: '2b2552ac50b23981d6aa3938e0fb3263f24dc16906627652a8e222c8872c470f',
  },
  {
    id: 'ORC2026',
    title:
      'ORC 2026 club certificates of individual H-boats (SUI 174, SUI 159, DEN 555, G-989, NED 94), ORC public API',
    url: 'https://data.orc.org/public/WPub.dll',
  },
  {
    id: 'North',
    title: 'North Sails H-Boat tuning guide (Stegger, Christiansen, Palm)',
    url: 'https://northsails.com/sailing/en/resources/h-boat-tuning-guide',
  },
  {
    id: 'Fritz',
    title: 'Fritz Segel, Das H-Boot Trimmbuch',
    url: 'https://fritz-segel.com/wp-content/uploads/2024/11/hboottrimm.pdf',
  },
  {
    id: 'FritzSV',
    title: 'Fritz Segel, Trimhandbok (Swedish, 2025-04-21)',
    url: 'https://media.h-boat.se/2026/02/Fritz-Trimhandbok_swe_2025-04-21.pdf',
  },
  {
    id: 'hwiki',
    title: 'H-vene.net wiki: history, mast trim, shrouds, forestay, backstay, spinnaker, winches',
    url: 'https://h-vene.net/hwiki/',
  },
  {
    id: 'Selden',
    title: 'Selden keelboat catalogue, mast sections (candidate section properties)',
    url: 'https://www.seldenmast.com/',
  },
]
