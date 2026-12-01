# An agent command

This folder is a Devlyn extension whose agent command the owner's own agent carries out.

- `plugin.json`: `contributes.agentCommands` declares the command, its small input form and the instructions file the agent follows; `engines` names the agents it is for.
- `skills/write-note/SKILL.md`: the instructions. Read package files from the package root Devlyn supplies, and write output to the selected workspace. Never ask for keys or passwords in an input: inputs reach the agent and its transcript.
- `plugin.files.json`: every file the package carries.

Run `devlyn-plugin validate .` and `devlyn-plugin pack .`. See the kit's `docs/manifest.md`.
