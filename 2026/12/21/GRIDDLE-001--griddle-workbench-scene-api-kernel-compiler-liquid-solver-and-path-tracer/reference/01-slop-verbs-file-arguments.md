---
Title: Can an app verb take a file name?
Ticket: GRIDDLE-001
Status: active
Topics:
    - griddle
    - workbench
DocType: reference
Intent: long-term
Owners: []
RelatedFiles: []
ExternalSources: []
Summary: "jsverbs supports file arguments, slop refuses them; how slop could read a file safely itself."
LastUpdated: 2026-12-21T17:30:00-05:00
WhatFor: "Deciding whether and how slop verbs should accept file names."
WhenToUse: "When changing slop's app verbs."
---

# Can an app verb take a file name?

Not today. A slop verb gets file contents through stdin or as text in a flag. go-go-goja's jsverbs does support file arguments, and slop switches them off. They can be brought back safely if slop reads the file itself, from a path that the person typed, and hands the verb only the contents.

Read for this note: slop-computer `39162211`, glazed `a7fdfda5` and go-go-goja `c265ae03` (checkouts). slop builds against newer releases of the last two, so their line numbers below are from glazed v1.5.0 (`37fd1434`) and go-go-goja `6c1d7a6d7817`. Statements marked *tested* come from a small program built against those two versions.

## What jsverbs supports

A field's `type` is mapped to a Glazed type by `glazedFieldType` (go-go-goja `pkg/jsverbs/command.go:281`). The types that read files are:

| Type in the verb | What the function receives |
| --- | --- |
| `stringFromFile`, `stringFromFiles` | the text (several files are joined) |
| `stringListFromFile`, `stringListFromFiles` | the lines, or the list in a JSON or YAML file |
| `objectFromFile`, `objectListFromFile`, `objectListFromFiles` | parsed JSON or YAML; the list types also read CSV |
| `file`, `fileList` | a `FileData` object: contents, name, absolute path, size, permissions |
| `keyValue` | a map, read from a file when the value is `@path` |

Glazed opens the file while it parses the command line, before any JavaScript runs: `ParseField` in `pkg/cmds/fields/parse.go:82`, then `parseFromFileName` (`:352`) or `GetFileData` (`file.go:80`). There is no size limit, and `-` reads stdin.

Binary files do not survive as strings. A 174,871-byte JPEG read with `stringFromFile` arrived as 168,152 characters, with replacement characters in place of the invalid bytes (*tested*). `file` keeps the bytes in `RawContent`, as an array with one number per byte, and also tells the verb the absolute path.

Files are already read by name elsewhere. go-go-goja documents and tests `objectFromFile` (`pkg/doc/09-jsverbs-example-fixture-format.md:130`, `pkg/jsverbs/jsverbs_test.go:312`), and its host programs can give verbs an `fs` module (`examples/jsverbs/basic/fswatch.js:2`). No slop app can. Grove tells people to pass `--text "$(cat BACKLOG.md)"` because "verbs read no files" (`apps/grove/verbs/lab.js:58`), which fails for binary data and for files near the system's limit on command length (1 MiB on macOS).

## Where slop refuses, and what the reason covers

`checkTypes` (`pkg/appverbs/remote.go:66`) runs at the end of `Scan` (`appverbs.go:197`) and rejects any type outside `plainTypes` (`remote.go:35`). One such field makes all of the app's verbs fail. The comment above `plainTypes` gives two reasons:

1. **On the server, the caller would name a server path.** This is real. MCP and `slop app verb --values` run the verb on the server (`Run`, `remote.go:327`), and Glazed treats a string in a map as command-line text (`gather-fields.go:62`). A path given that way was opened for `stringFromFile`, `file` and `keyValue` (*tested*).
2. **In the CLI, a default could name one of the person's files.** This does not happen with Glazed v1.5.0. A `stringFromFile` default is passed on as text, and the other types I gave a path as default refused to build or passed it on unread (*tested*). It is still wise to forbid defaults, because Glazed has an open question about what they should mean (`field-type.go:11`).

Neither reason applies to a path that the person types on their own machine. That is the same decision as `< file`. One difference remains: with `<` the person's shell opens the file, while with a file field the app declares that a word is a path. An app update could turn a plain field into a file field under an existing script. The stdin field has a similar risk, which its design accepted; pinned aliases avoid it.

## Recommendation: a `file` field that slop reads

```js
fields: { image: { type: "file", format: "base64", max: "20MiB", help: "The picture" } }
// slop on griddle-log post add "Caustics" --image out/ring.jpg
// the function receives { name: "ring.jpg", size: 174871, data: "/9j/4AAQ…" }, or null
```

- **Only the CLI reads, and only a typed path.** The verb gets the base name, the size and the contents, never the directory.
- **`format` is `text` (the default, must be UTF-8) or `base64`.** Base64 is the useful form for bytes, since calls to the actor are JSON.
- **`max` counts file bytes**, with the limits of stdin: 16 MiB by default, 64 MiB at most. 64 MiB is about 85 MiB as base64, which fits the API's 96 MiB body (`pkg/doors/api/api.go:19`).
- **`default`, `choices`, `bind` and `section` are errors when the app is scanned.** `argument: true` and several file fields in one verb are fine.
- **MCP and `app verb` never take a path.** A string is an error. They may send the contents as `{name, data}`, so the verb stays usable there.
- **Directories, terminals and `-` are refused.** Pipes work, so `--image <(convert …)` does too.

Glazed never sees the new type. slop already wraps the jsverbs parser to turn `stdin` fields into optional string flags, and puts the real value in before the call. A file field follows the same route, so go-go-goja and glazed need no change.

## What changes in slop-computer

| Where | Change |
| --- | --- |
| `pkg/appverbs/filefield.go` (new) | `FileField`, its parsing, `resolve`, JSON value, schema and help |
| `stdin.go:188` `verb`, `:226` `section` | recognise `type: "file"`, record it, rewrite it to `string`; refuse it in sections |
| `appverbs.go:183`, `:197` | `Registry` keeps each verb's file fields; `Scan` fills them in |
| `appverbs.go:371`, `:572` | option `WithFiles`; `invoker` resolves file fields before it creates the VM |
| `remote.go:85` `Values`, `:261` `InputSchema` | accept `{name, data}`, refuse strings; describe the object |
| `remote.go:74` | the refusal of the other types suggests `type: "file"` |
| `cmd/slop/cmds/appverbs.go:202` | pass `WithFiles(openFile)`, next to `WithStdin` |
| `pkg/doc/tutorials/04-app-verbs.md:246`, `:335`, `:410` and `topics/41-using-app-verbs.md` | document it |

```go
// The CLI passes an opener; Run on the server has none, so a path cannot be read there.
type Opener func(path string) (io.ReadCloser, error) // refuses directories, terminals and "-"
func WithFiles(open Opener) Option { return func(o *options) { o.open = open } }

func (f *FileField) resolve(ctx context.Context, cur any, open Opener) (*fileValue, error) {
	switch v := cur.(type) {
	case *fileValue: // contents given as JSON, checked by Values
		return v, nil
	case string: // what the person typed; a default was refused by Scan
		if open == nil {
			return nil, fmt.Errorf("--%s: a path is read only by the slop command line", f.Flag)
		}
		data, err := readUpTo(ctx, open, v, f.Max) // reads Max+1 bytes, ends with ctx
		if err != nil {
			return nil, fmt.Errorf("--%s: %w", f.Flag, err)
		}
		return f.value(filepath.Base(v), data) // checks UTF-8, or encodes base64
	}
	if f.Required {
		return nil, fmt.Errorf("--%s needs a file", f.Flag)
	}
	return nil, nil
}
```

An older CLI or server refuses every verb of an app that uses the new type, so the release has to be installed before the first app declares one.

## Tests

- A text file and a JPEG arrive unchanged, as a flag and as a positional argument; base64 decodes to the same SHA-256.
- The verb sees the base name only; the directory appears nowhere in its arguments.
- Exactly `max` bytes pass and one more is an error; so are invalid UTF-8 in `text`, a missing file, a directory, a terminal and `-`. The verb does not run in any of these cases.
- A pipe works, and a pipe that never ends stops with the context.
- `default`, `choices`, `bind`, a section and an unknown format fail in `Scan`. `TestFileFieldsRefused` (`remote_test.go:141`) keeps its other types, and its `file` case still fails because of the default.
- Through `Run`, a string that names an existing file is refused and the file is not opened; `{name, data}` works, and bad base64 or too much data is an error.
- `InputSchema`, `--help` and a TypeScript verb file describe the field correctly.

A smaller first step would be `format: "base64"` for the existing stdin field: `slop … post add "Title" < ring.jpg` would then work without piping through `base64`.
