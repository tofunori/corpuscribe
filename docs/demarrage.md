# Premiers pas avec Corpuscribe

Corpuscribe aide à retrouver des formulations dans des articles scientifiques et à relire un paragraphe avec son contexte. La démonstration utilise deux phrases fictives en anglais. Tu peux la lancer sans Python, sans clé API et sans fournir de document personnel.

## Installer la version 0.2.1

1. Installe la version **LTS** de [Node.js](https://nodejs.org/fr/download). Elle comprend la commande `npm`.
2. [Télécharge le fichier ZIP](https://github.com/tofunori/corpuscribe/archive/refs/tags/v0.2.1.zip), décompresse-le et garde le dossier à un emplacement stable.
3. Repère le dossier qui contient `package.json`. Sur Mac, ouvre Terminal, tape `cd` suivi d’un espace, glisse le dossier dans la fenêtre et appuie sur Retour. Sous Windows, ouvre ce dossier dans l’Explorateur de fichiers, tape `cmd` dans la barre d’adresse et appuie sur Entrée. Sous Linux, ouvre un terminal dans ce dossier.
4. Exécute les deux commandes suivantes, une à la fois. La première télécharge les composants nécessaires. La seconde lance une recherche locale.

```bash
npm ci
npm run demo
```

Tu devrais obtenir cette ligne.

```text
Demo passed. Fictional result: These assumptions may underestimate melt. (demo:paper-a, page 4)
```

La démonstration crée la base fictive `data/fictional-v1.sqlite`. Elle affiche ensuite les réglages à copier pour ton assistant. Ces lignes contiennent les chemins de ton ordinateur. Garde-les privés.

## Connecter l’assistant

Choisis l’application que tu utilises. Conserve les autres réglages déjà présents.

- **[Codex](https://developers.openai.com/codex/mcp/)** — Ouvre le fichier `~/.codex/config.toml` dans un éditeur de texte. Copie les trois lignes qui commencent par le titre `[mcp_servers.corpuscribe]`. Si cette entrée existe déjà, remplace ses réglages. Enregistre puis relance Codex.
- **[Claude Desktop](https://modelcontextprotocol.io/docs/develop/connect-local-servers)** — Dans les réglages, ouvre **Developer → Edit Config**. Si le fichier est vide, colle le bloc JSON complet affiché pour Claude Desktop. Si la rubrique `mcpServers` existe déjà, ajoute seulement l’entrée `"corpuscribe"` dans cette rubrique. Sépare les entrées par une virgule. Enregistre, quitte complètement l’application et relance-la.

Dans une nouvelle conversation, demande à ton assistant de faire une recherche.

> Avec Corpuscribe, retrouve « may underestimate » dans la base locale et montre-moi la phrase exacte, l’identifiant de l’article et la page.

Tu devrais retrouver la phrase du test à la page 4. Pour essayer la relecture, utilise cet exemple.

> Avec Corpuscribe Lite, vérifie si la deuxième phrase découle naturellement de la première. Préserve le degré d’incertitude et montre-moi tes suggestions avant toute modification. « The sensor missed two storms. These gaps may affect the seasonal mean. »

## Passer à tes articles

Le serveur principal lit une base SQLite préparée. Il ne suffit pas de lui indiquer le dossier de tes PDF. Le [guide de préparation](database.md) et le [modèle fictif](../examples/demo.sql) décrivent les informations à conserver pour chaque phrase. Le [serveur de français québécois](quebecois.md) est distinct.

Si tu disposes déjà d’une base compatible, remplace uniquement le chemin qui suit `--database` par le chemin complet de cette base dans la configuration. Relance l’assistant et demande-lui de compter les articles avec `corpus_status`. Vérifie ensuite une phrase dont tu connais la source.

La démonstration ne contient ni profil de revue ni préférences personnelles. La recherche et les vérifications locales fonctionnent sans Gemini. Une analyse en ligne autorisée peut transmettre du texte à Google. Ton assistant peut aussi transmettre des extraits à son propre fournisseur. Consulte les [précautions de confidentialité](../README.md#privacy) avant de manipuler des textes inédits.

## En cas de difficulté

- Si la commande `npm` est introuvable, ferme le terminal et rouvre-le après avoir installé Node.js.
- Si `package.json` est introuvable, vérifie que tu as ouvert le bon dossier après décompression.
- Si la démonstration fonctionne et que ton assistant ne trouve rien, vérifie les chemins dans sa configuration. Si tu as déplacé le dossier, relance `npm run demo` et actualise les réglages.
- Si un profil manque, commence par une recherche sans préciser de section.
