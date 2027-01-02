# Signal 7 frozen basket primary-source verification

Verification date: 2026-08-29. Scope: `2026-Q3-v1` identity map only. This is source evidence, not Canon and not a Signal 7 conclusion.

## LIVE instruments

| Ticker | Verified identity | Primary SEC evidence |
|---|---|---|
| ORCL | Oracle Corporation; 4.950% notes due 2031; CUSIP `68389XDX0`; ISIN `US68389XDX03`; maturity 2031-02-04; senior unsecured | [Issuer free-writing prospectus](https://www.sec.gov/Archives/edgar/data/1341439/000119312526033882/d44245dfwp.htm) gives issuer, coupon, maturity, CUSIP and ISIN. [Oracle 2026 10-K](https://www.sec.gov/Archives/edgar/data/1341439/000119312526277521/orcl-20260531.htm) identifies the 4.95% February 2031 notes as senior notes and states the senior notes rank with Oracle's unsecured senior indebtedness. |
| EQIX | Equinix, Inc.; 2.150% senior notes due 2030; CUSIP `29444UBG0`; ISIN `US29444UBG04`; maturity 2030-07-15; senior | [Issuer free-writing prospectus](https://www.sec.gov/Archives/edgar/data/1101239/000119312520163801/d932576dfwp.htm) gives the issuer, security title, coupon, maturity, CUSIP and ISIN. This check corrected the prior map's `29444UBH8` / `US29444UBH86`, which the same filing assigns to the separate 3.000% notes due 2050. |
| DLR | Digital Realty Trust, L.P.; 3.600% notes due 2029; CUSIP `25389JAU0`; ISIN `US25389JAU07`; maturity 2029-07-01; senior unsecured | [Issuer prospectus supplement](https://www.sec.gov/Archives/edgar/data/1297996/000119312519171263/d728078d424b2.htm) gives legal issuer, coupon, maturity and direct senior-unsecured ranking. The [issuer free-writing prospectus](https://www.sec.gov/Archives/edgar/data/1297996/000119312519169393/d762785dfwp.htm) supplies the frozen CUSIP/ISIN identity; the [issuer 8-K](https://www.sec.gov/Archives/edgar/data/1297996/000119312519173689/d764945d8k.htm) independently confirms issuance and ranking. |

Tests deliberately do not treat duplicated constants as proof of these facts. They verify map shape and collector behavior; this evidence record documents the human primary-source check.

## UNRESOLVED issuers

The following remain explicit because current primary filings establish debt existence but do not establish the exact eligible TRACE identity required by the frozen map:

- CRWV: CoreWeave's filed 9.625% senior-notes indenture leaves the global note's CUSIP and ISIN blank. A share-linked structured-product identifier or temporary Regulation S identifier is not the 144A TRACE security. [SEC indenture](https://www.sec.gov/Archives/edgar/data/1769628/000176962826000291/exhibit41.htm)
- APLD: Applied Digital's filing establishes subsidiary-issued 7.000% senior secured notes due 2031, but the filed issuer materials reviewed do not print an assigned note CUSIP/ISIN. [SEC 8-K](https://www.sec.gov/Archives/edgar/data/1144879/000149315226028899/form8-k.htm)
- NBIS: Nebius convertible-note forms use blank CUSIP/ISIN placeholders. The ordinary-share identifier is not a TRACE bond identity. [SEC note form](https://www.sec.gov/Archives/edgar/data/1513845/000110465925055197/tm2516825d1_ex99-4.htm)
- IREN: IREN's filing establishes the 1.00% convertible senior notes due 2033; the filed note form/indenture reviewed does not print the assigned exact CUSIP/ISIN. [SEC 8-K](https://www.sec.gov/Archives/edgar/data/1878848/000114036126021285/ef20073507_8k.htm)

Research remains fail-closed: discovery of a market-data identifier outside primary evidence is not enough to promote an issuer to `LIVE`.
