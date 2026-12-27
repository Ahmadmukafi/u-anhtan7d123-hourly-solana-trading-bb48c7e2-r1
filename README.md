# Hourly Solana Rotation Bot

[![make.fun · u-anhtan7d123-hourly-solana-trading-bb48c7e2](https://make.fun/badge/u-anhtan7d123-hourly-solana-trading-bb48c7e2.svg)](https://make.fun/bounty/u-anhtan7d123-hourly-solana-trading-bb48c7e2?utm_source=github&utm_medium=readme&utm_campaign=u-anhtan7d123-hourly-solana-trading-bb48c7e2)
[![rank](https://make.fun/badge/u-anhtan7d123-hourly-solana-trading-bb48c7e2/Ahmadmukafi/u-anhtan7d123-hourly-solana-trading-bb48c7e2-r1/rank.svg)](https://make.fun/bounty/u-anhtan7d123-hourly-solana-trading-bb48c7e2/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-anhtan7d123-hourly-solana-trading-bb48c7e2)
[![reward](https://make.fun/badge/u-anhtan7d123-hourly-solana-trading-bb48c7e2/Ahmadmukafi/u-anhtan7d123-hourly-solana-trading-bb48c7e2-r1/reward.svg)](https://make.fun/bounty/u-anhtan7d123-hourly-solana-trading-bb48c7e2?utm_source=github&utm_medium=readme&utm_campaign=u-anhtan7d123-hourly-solana-trading-bb48c7e2)

Deterministic bars-replay/v1 bot for hourly Solana token bars. Every 12 bars it ranks the universe by a blended 24h/72h trailing return with a volatility penalty, keeps only names above their EMA, and holds the top three equally weighted (subject to the weight cap), sitting in cash when nothing trends. Exits go out on the rebalance bar and replacement buys one bar later, since sell proceeds cannot fund same-reply buys.
