# Glossary

**Player**: a person signed in to chess-coach. Anyone can sign up.

**Game**: one finished chess.com game, with its moves and clock times. A Game is stored and analysed once, however many Players link either of its players.

**Analysis**: the engine's verdict on every move of a Game, run on the server.

**Game Report**: what one Analysed Game teaches the Player: the Game on a board with each Mistake's move, the engine's best move and the win chance it cost, what the Game cost in each Weakness Area against the Player's usual, and a way to train that Game's Mistake Drills at once. It is not the **Review**, which ends a single Drill.

**Import Check**: one look at chess.com for the Linked Account's Games that are not imported yet. The app runs one on its own while the Player is active and when they open it; the Player can also start one.

**Mistake**: a move in a Player's own Game that lost 10 or more points of win chance, by lichess's win-chance measure. Mistakes are the raw material for training.

**Drill**: a position the Player is asked to solve again later, on a schedule that adapts to their answers. The three kinds are a **Mistake Drill**, taken from a Mistake of 10 or more points of win chance; an **Opening Drill**, taken from the Repertoire; and a **Puzzle Drill**, taken from the public lichess puzzle collection to top up a Focus when the Player's own Mistakes in that area run out.

**Linked Account**: the one chess.com username a Player trains on. No proof of ownership is asked, because chess.com game data is public. When a Player switches to another username, the old one is **Set Aside**: its Games, Drills and Answers are kept but leave training, and they come back as they were if the Player links it again.

**Backfill**: the first import after a Player links an account, covering their most recent 300 blitz and rapid Games. Every later Game is imported and analysed as it is played.

**Repertoire**: the opening lines a Player trains. It is built from the moves the Player plays most often in their Games, corrected where the Analysis found a Mistake, and extended with replies that opponents at the Player's level often play, taken from public lichess game statistics. The Player can edit any move.

**Session**: the Player's daily training, about 15 minutes, made of the Drills due that day plus extra Drills for the current Focus.

**Weakness Area**: one way a Player loses games, measured from their Analysed Games. The four areas are **Game Phase** (Mistakes per 100 moves in the opening, middlegame and endgame), **Rushed Moves** (Mistakes made quickly while plenty of clock time was left), **Time Trouble** (Mistakes made with little clock time left) and **Missed Wins** (winning positions that ended in a draw or loss, and tactics the Player could have played but missed).

**Focus**: the Weakness Area a Player trains extra for one week, picked as the area that cost the Player the most win chance per game over their last 100 Analysed Games. The Player can override it. The Focus also changes how Drills are played: Rushed Moves makes the Player wait 5 seconds before moving, Time Trouble puts Drills on a clock, Missed Wins makes the Player play the winning position out against the engine until the win is safe, and Game Phase only adds Drills from the weak phase.

**Solve**: finding a Drill's move on the first Try, with or without a Hint. For a Mistake Drill any move that loses at most 5 points of win chance compared with the engine's best move counts; a Puzzle Drill needs the puzzle's moves and an Opening Drill the Repertoire move. A move found only after a wrong Try, or shown with Show answer, does not Solve the Drill. A Mistake Drill whose first move is Solved goes on as a Combination. When a Drill ends, the Player sees its Review.

**Try**: one move the Player plays in search of the move a Drill asks for. A wrong Try is taken back at once and the Player can try again, but the Drill can no longer be Solved.

**Combination**: the follow-up of a Mistake Drill after its first move is found: the opponent replies and the Player finds up to 3 of their own moves in turn. Any move about as good as the engine's best counts; a wrong Try, a Hint or Show answer on a later move makes the Drill Hard, and a wrong Try or Show answer there also leaves it not Solved.

**Review**: the end of a Drill, where the Player steps through its moves one at a time, backwards and forwards, and on into the engine's continuation. Nothing plays by itself; the Player can replay the line from its start.

**Hint**: help with the move a Drill asks for, in two steps: the first highlights the piece to move, the second also marks its target square. A Drill Solved after a Hint counts as Hard.

**Answer**: the graded result of a Drill each time it is shown, or of one Player move each time a line is played, recorded with the moves played, the time taken and whether it Solved the Drill. It is saved as soon as its grade is final, so a wrong first Try counts even if the Player leaves. Answers are never changed or removed; each Drill's next date follows from its Answers.

**Progress**: the Player's chess.com rating over time, each Weakness Area's cost over time, and an optional target rating the Player sets.

**Ready Offline**: the state in which everything a Player needs to train (Drills, Repertoire, Analysed Games, Progress and enough Puzzle Drills for each Weakness Area) is on their device, so they can train with no connection.
