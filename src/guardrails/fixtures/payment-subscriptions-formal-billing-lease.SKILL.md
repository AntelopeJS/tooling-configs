## Coverage record

| Model action                             | Code                                                                                                                                                                            |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Init`                                   | a live, active record due now, with no lease and no pinned attempt (records.ts:24-64)                                                                                           |
| `Load`, `Claim`                          | `claim`: Now(), load, the due and lease checks, the lease write (engine.ts:166-180); `act` then returns early or decides and performs (engine.ts:182-188, transitions.ts:58-72) |
| `AfterClaim`                             | `perform`'s held and expired-replay checks (engine.ts:222-228) and the fingerprint the decision keeps (transitions.ts:45-56)                                                    |
| `Pin`, `PinReply`                        | `pinAttemptMethod` (engine.ts:195-208), its lost compare-and-set throwing (lines 229-231, 153-155), and the deadline recheck (lines 233-241)                                    |
| `Charge`                                 | `charge` with `ChargeKey` (engine.ts:266-277, transitions.ts:74-79), the outcome and error mapping (engine.ts:243-263, transitions.ts:36-43)                                    |
| `CommitLoad`, `CommitWrite`              | `commit`: reload, `Apply` with its fingerprint check, `Finalize`, five writes, then the throw (engine.ts:284-305, 80-95; transitions.ts:125-225, 243-297)                       |
| `Release`, `ReleaseWrite`, `ReleaseLoad` | `release` and `releasePatch` (engine.ts:316-346)                                                                                                                                |
| `Crash`                                  | a process that dies: whatever it held is gone and its lease stays (engine.ts:153-155 for the throws that end a process the same way)                                            |
| `Tick`                                   | the clock (clock.ts:9-11)                                                                                                                                                       |
| no action                                | `sweep` and the triggers only start `process` (engine.ts:132-145, triggers.ts); `Load` is enabled whenever the record is claimable                                              |

The sync commit is `a5e40c6` on AntelopeJS/payment-subscriptions `campaign/integration`. `src/engine.ts` last changed in `b7f47ad`, `src/transitions.ts` and `src/records.ts` in `bc1ae04`.
