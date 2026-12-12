import type { Address, Reserve } from "./types.ts";
import { EXPLORER } from "./domain.ts";

// Optimism reserve address → CoinGecko ID. Wrapper references name the underlying market.
const markets: Partial<Record<Address, { id: string; underlying?: string }>> = {
  "0x0b2c639c533813f4aa9d7837caf62653d097ff85": { id: "usd-coin" }, // USDC
  "0x4200000000000000000000000000000000000006": { id: "l2-standard-bridged-weth-optimism" }, // WETH
  "0x94b008aa00579c1307b0ef2c499ad98a8ce58e58": { id: "bridged-usdt" }, // USDT
  "0xdcb612005417dc906ff72c87df732e5a90d49e11": { id: "euro-coin" }, // EURC
  "0x80eede496655fb9047dd39d9f418d5483ed600df": { id: "frax-usd" }, // frxUSD
  "0x5a7facb970d094b6c7ff1df0ea68d99e6e73cbff": { id: "wrapped-eeth" }, // weETH
  "0x657e8c867d8b37dcc18fa4caead9c45eb088c642": { id: "ether-fi-staked-btc" }, // eBTC
  "0xe0080d2f853ecddbd81a643dc10da075df26fd3f": { id: "ether-fi" }, // ETHFI
  "0x4200000000000000000000000000000000000042": { id: "optimism" }, // OP
  "0xd83e3d560ba6f05094d9d8b3eb8aaea571d1864e": { id: "wrapped-hype" }, // WHYPE
  "0xa519afbc91986c0e7501d7e34968fee51cd901ac": { id: "hyperbeat-x-ether-fi-hype" }, // beHYPE
  "0xf0bb20865277abd641a307ece5ee04e79073416c": { id: "ether-fi-liquid-eth" }, // liquidETH
  "0xca5921df65e2e1b0b98ae91c0187ba80d4124898": { id: "etherfi-liquid-reserve" }, // liquidRESERVE
  "0xcc476b1a49bcdf5192561e87b6fb8ea78aa28c13": { id: "liquid-euro" }, // weEUR
  "0xc1e636aae7d6b46229fc2c362d562610519e8d7c": { id: "wrapped-sp500-xstock", underlying: "wSPYx" }, // iwSPYx
  "0x41a7f2bb9789199654c206f09392674c1af6676c": { id: "pax-gold", underlying: "PAXG" }, // iPAXG
  "0x3c99d3a81b27583b2e26dbd387c10411f2763516": { id: "wrapped-nasdaq-xstock", underlying: "wQQQx" }, // iwQQQx
  "0x5f8b2d2b97ad4d63188f44965778f6004d5bc387": { id: "tbll-xstock", underlying: "TBLLx" }, // iwTBLLx
  "0x01bff41798a0bcf287b996046ca68b395dbc1071": { id: "usdt0" }, // USD₮0
  "0x5168e0cdeb3f308f47fdf0d9a2e250a2135c3cf5": { id: "paxgy", underlying: "PAXGy" }, // iPAXGy
  "0xd4dd9e2f021bb459d5a5f6c24c12fe09c5d45553": { id: "frankencoin" }, // ZCHF
  "0xe7e553cd128f0011777323a0b44a7b96ea1cb540": { id: "wrapped-sp500-xstock" }, // wSPYx
  "0x4c1ae29c159838fc1b224636e28e086eb69101f7": { id: "wrapped-nasdaq-xstock" }, // wQQQx
  "0x461b25b99606fe169d6f0dd6816650ef6536403e": { id: "tbll-xstock", underlying: "TBLLx" }, // wTBLLx
};

// These tokens have a verified GeckoTerminal market, but no standalone coin ID.
const onchain: Partial<Record<Address, "eth" | "optimism">> = {
  "0x86b5780b606940eb59a062aa85a07959518c0161": "eth",
  "0x5f46d540b6ed704c3c8789105f30e075aa900726": "optimism",
  "0x08c6f91e2b681faf5e17227f2a44c307b3c1364c": "eth",
};

export function tokenMarket(reserve: Reserve) {
  const address = reserve.address.toLowerCase() as Address;
  const market = markets[address];
  if (market)
    return {
      href: "https://www.coingecko.com/en/coins/" + market.id,
      title: (market.underlying ? "Underlying " + market.underlying : reserve.symbol) + " on CoinGecko",
    };
  if (onchain[address])
    return {
      href: "https://www.geckoterminal.com/" + onchain[address] + "/tokens/" + address,
      title: reserve.symbol + " on GeckoTerminal · " + (onchain[address] === "eth" ? "Ethereum" : "Optimism"),
    };
  return { href: EXPLORER + "/token/" + address, title: reserve.symbol + " on Optimism Explorer" };
}
