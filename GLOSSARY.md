# Glossary

**Player**: a person signed in to chess-coach. Anyone can sign up.

**Game**: one finished chess.com game imported for a Player, with its moves and clock times.

**Analysis**: the engine's verdict on every move of a Game, run on the server.

**Mistake**: a move in a Player's own Game that the Analysis marks as losing significant winning chances. Mistakes are the raw material for training.

**Drill**: a position the Player is asked to solve again later. The two kinds are a **Mistake Drill**, taken from a Mistake, and an **Opening Drill**, taken from the Player's opening lines.

**Linked Account**: the one chess.com username a Player has connected. No proof of ownership is asked, because chess.com game data is public.

**Backfill**: the first import after a Player links an account, covering their most recent 300 blitz and rapid Games. Every later Game is imported and analysed as it is played.

**Repertoire**: the opening lines a Player trains. It is built from the moves the Player plays most often in their Games, corrected where the Analysis found a Mistake, and extended with replies that opponents at the Player's level often play, taken from public lichess game statistics. The Player can edit any move.
