# Anime IQ

An estimate of how much anime someone knows. 100 is a player with an even chance at a middling picture (difficulty 50) without extra clues. It is a game number. It is not related to intelligence, and it is separate from any matchmaking rank.

## The idea

Every question has a difficulty from 0 to 100. Getting a hard one right says more than getting an easy one right. The estimate moves only by what an answer reveals, so someone who gets 80% of hard pictures is ahead of someone who gets 100% of easy ones.

For ability `a` and a question of difficulty `d`:

```
b      = (d − 50) × 0.04 − 0.35 × extra clues shown (at most 2) − speed (at most 0.12)
knows  = 1 / (1 + e^(b − a))
p      = guess + (1 − 0.05 − guess) × knows
```

`guess` is 1 divided by the number of options for multiple choice, and 0 for typing. A right answer moves `a` up by how surprising it was, a miss moves it down, and both narrow the uncertainty (an online Bayesian update). **Anime IQ = 100 + 15 × a.** It is shown with the range it is probably in (95%).

For a miss, the clues and time of the whole question count, because the player had them all.

## What counts, in order

1. **Right or wrong, against difficulty.** By far the most.
2. **Clue stage.** Each extra clue is worth about 5 points of difference. In Mind Games up to five clues count, 0.25 units each, because every one is a separate picture rather than more of the same one.
3. **Speed.** At most 0.12 units, about a third of one clue. In testing, answering everything instantly changed the result by 1 point.

## What does not count

| Reason | Meaning |
|---|---|
| `repeat` | The same question, or a frame this player has seen before. |
| `too_easy` | A right answer that was more than 90% certain. It proves nothing, so farming Easy stops paying. A miss always counts. |
| `title_known` | A filter had already given the title away. |
| `revenge` | Revenge repeats shows on purpose. |
| `connection` | Pictures did not load properly. |
| `too_fast` | Right in under 0.7 seconds, faster than reading the picture. |
| `idle` | The player let the whole match time out. |

More pictures of one show count less each time, down to a fifth.

## Provisional

It is marked provisional until there are 60 counted answers (weighted), 30 different shows, 20 Medium or Hard questions, 4 genres with 5 answers each, and an uncertainty of 5 points or less. `needs` lists what is missing. Easy questions alone never settle it.

## Examples, from the real formula

| Play | Anime IQ | Range | |
|---|---|---|---|
| 8 medium questions, 6 right | 115 | 91–140 | provisional |
| 120 mixed, half right | 99 | 92–105 | settled |
| 120 mixed, 80% right | 130 | 121–139 | settled |
| The same, every answer instant | 131 | 121–140 | settled |
| The same, always on the last clue | 117 | 108–126 | settled |
| 120 hard, half right | 112 | 106–118 | settled |
| 120 easy, all right | 119 | 90–148 | provisional, for ever |
| 3,000 easy, all right | 119 | 90–148 | unchanged |
| 40 pictures repeated ten times | 134 | 112–156 | provisional; 360 repeats ignored |

## Limits

- Question difficulty is mostly a prediction until enough people have played, so the scale can shift a little.
- It cannot tell knowledge from searching the web during a match.
- With few players nobody can say what is normal, so there is no "better than x% of players", and there should not be one yet.
- It measures recognising pictures from the shows in this game, nothing wider.

The number is always worked out again from the stored answers (`packages/rules/iq.ts`), so a better formula applies to everyone's past. `version` says which one was used. Tests: `tests/iq.test.ts`.
