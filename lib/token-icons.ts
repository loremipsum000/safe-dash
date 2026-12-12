import type { Address } from "./types.ts";

// Use the deployed Optimism token address to disambiguate shares and symbols.
export const tokenIcons: Partial<Record<Address, string>> = {
  "0x0b2c639c533813f4aa9d7837caf62653d097ff85": "usdc.webp",
  "0x4200000000000000000000000000000000000006": "weth.webp",
  "0x94b008aa00579c1307b0ef2c499ad98a8ce58e58": "usdt.svg",
  "0xdcb612005417dc906ff72c87df732e5a90d49e11": "eurc.svg",
  "0x80eede496655fb9047dd39d9f418d5483ed600df": "frxusd.webp",
  "0x5a7facb970d094b6c7ff1df0ea68d99e6e73cbff": "weeth.svg",
  "0x657e8c867d8b37dcc18fa4caead9c45eb088c642": "ebtc.webp",
  "0x939778d83b46b456224a33fb59630b11dec56663": "eusd.svg",
  // etherfi-protocol/design_assets, logos/ETHFI.svg.
  "0xe0080d2f853ecddbd81a643dc10da075df26fd3f": "ethfi.svg",
  // Staked ETHFI uses the underlying governance token mark.
  "0x86b5780b606940eb59a062aa85a07959518c0161": "ethfi.svg",
  "0x4200000000000000000000000000000000000042": "op.svg",
  "0xd83e3d560ba6f05094d9d8b3eb8aaea571d1864e": "whype.jpg",
  "0xa519afbc91986c0e7501d7e34968fee51cd901ac": "behype.webp",
  "0xf0bb20865277abd641a307ece5ee04e79073416c": "liquideth.svg",
  "0x5f46d540b6ed704c3c8789105f30e075aa900726": "liquidbtc.svg",
  "0x08c6f91e2b681faf5e17227f2a44c307b3c1364c": "liquidusd.svg",
  "0xca5921df65e2e1b0b98ae91c0187ba80d4124898": "liquidreserve.jpg",
  "0xcc476b1a49bcdf5192561e87b6fb8ea78aa28c13": "weeur.svg",
  "0x17bc8ffd82b8a36e737ca1141c025089589b915e": "liquidrwa.svg",
  // Wrapped xStocks use Backed's product artwork. QQQx and TBLLx share the Invesco mark.
  "0xc1e636aae7d6b46229fc2c362d562610519e8d7c": "spyx.png",
  "0x3c99d3a81b27583b2e26dbd387c10411f2763516": "invesco.png",
  "0x5f8b2d2b97ad4d63188f44965778f6004d5bc387": "invesco.png",
  "0xe7e553cd128f0011777323a0b44a7b96ea1cb540": "spyx.png",
  "0x4c1ae29c159838fc1b224636e28e086eb69101f7": "invesco.png",
  "0x461b25b99606fe169d6f0dd6816650ef6536403e": "invesco.png",
  "0x01bff41798a0bcf287b996046ca68b395dbc1071": "usdt.svg",
  "0x41a7f2bb9789199654c206f09392674c1af6676c": "ipaxg.png",
  "0x5168e0cdeb3f308f47fdf0d9a2e250a2135c3cf5": "ipaxgy.png",
  "0xd4dd9e2f021bb459d5a5f6c24c12fe09c5d45553": "zchf.svg",
  "0x4299b11815f25db50fc56cd8a1c24cccdd2aeece": "liquiddefi.svg",
};
