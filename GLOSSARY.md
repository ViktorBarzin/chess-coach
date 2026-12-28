# Glossary

**Player**: a person signed in to chess-coach. Anyone can sign up.

**Game**: one finished chess.com game, with its moves and clock times. A Game is stored and analysed once, however many Players link either of its players.

**Analysis**: the engine's verdict on every move of a Game, run on the server.

**Mistake**: a move in a Player's own Game that lost 10 or more points of win chance, by lichess's win-chance measure. Mistakes are the raw material for training.

**Drill**: a position the Player is asked to solve again later, on a schedule that adapts to their answers. The three kinds are a **Mistake Drill**, taken from a Mistake of 10 or more points of win chance; an **Opening Drill**, taken from the Repertoire; and a **Puzzle Drill**, taken from the public lichess puzzle collection to top up a Focus when the Player's own Mistakes in that area run out.

**Linked Account**: the one chess.com username a Player trains on. No proof of ownership is asked, because chess.com game data is public. When a Player switches to another username, the old one is **Set Aside**: its Games, Drills and Answers are kept but leave training, and they come back as they were if the Player links it again.

**Backfill**: the first import after a Player links an account, covering their most recent 300 blitz and rapid Games. Every later Game is imported and analysed as it is played.

**Repertoire**: the opening lines a Player trains. It is built from the moves the Player plays most often in their Games, corrected where the Analysis found a Mistake, and extended with replies that opponents at the Player's level often play, taken from public lichess game statistics. The Player can edit any move.

**Session**: the Player's daily training, about 15 minutes, made of the Drills due that day plus extra Drills for the current Focus.

**Weakness Area**: one way a Player loses games, measured from their Analysed Games. The four areas are **Game Phase** (Mistakes per 100 moves in the opening, middlegame and endgame), **Rushed Moves** (Mistakes made quickly while plenty of clock time was left), **Time Trouble** (Mistakes made with little clock time left) and **Missed Wins** (winning positions that ended in a draw or loss, and tactics the Player could have played but missed).

**Focus**: the Weakness Area a Player trains extra for one week, picked as the area that cost the Player the most win chance per game over their last 100 Analysed Games. The Player can override it. The Focus also changes how Drills are played: Rushed Moves makes the Player wait 5 seconds before moving, Time Trouble puts Drills on a clock, Missed Wins makes the Player play the winning position out against the engine until the win is safe, and Game Phase only adds Drills from the weak phase.

**Solve**: answering a Drill with any move that loses at most 5 points of win chance compared with the engine's best move. After each answer the Player sees the engine's best move and its continuation.

**Answer**: one attempt at a Drill, recorded with the move played, the time taken and whether it Solved the Drill. Answers are never changed or removed; each Drill's next date follows from its Answers.

**Progress**: the Player's chess.com rating over time, each Weakness Area's cost over time, and an optional target rating the Player sets.

**Ready Offline**: the state in which everything a Player needs to train (Drills, Repertoire, Analysed Games, Progress and enough Puzzle Drills for each Weakness Area) is on their device, so they can train with no connection.
