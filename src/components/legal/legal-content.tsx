/**
 * Renders a legal text block that is stored as plain text in i18n JSON.
 *
 * Conventions in the source text:
 * - A line starting with "- " becomes a bullet item. Consecutive bullet
 *   lines are grouped into one <ul>.
 * - A line starting with "N. " (numbered) becomes an ordered item. Consecutive
 *   numbered lines are grouped into one <ol>.
 * - Any other non-empty line is a paragraph. A line that ends with ":" is
 *   rendered as a lead paragraph (sub-heading style).
 * - Blank lines are ignored; grouping is driven by consecutive line types.
 *
 * Kept as a server component: no client state, safe for the RSC pages.
 */
import type { ReactElement } from "react"

type Block =
    | { kind: "paragraph"; text: string }
    | { kind: "bullets"; items: string[] }
    | { kind: "numbered"; items: string[] }

const BULLET_PREFIX = /^- /
const NUMBERED_PREFIX = /^\d+\.\s+/

function parseLegalText(text: string): Block[] {
    const blocks: Block[] = []

    for (const rawLine of text.split("\n")) {
        const line = rawLine.trim()
        if (line.length === 0) continue

        if (BULLET_PREFIX.test(line)) {
            const item = line.replace(BULLET_PREFIX, "")
            const last = blocks[blocks.length - 1]
            if (last && last.kind === "bullets") {
                last.items.push(item)
            } else {
                blocks.push({ kind: "bullets", items: [item] })
            }
            continue
        }

        if (NUMBERED_PREFIX.test(line)) {
            const item = line.replace(NUMBERED_PREFIX, "")
            const last = blocks[blocks.length - 1]
            if (last && last.kind === "numbered") {
                last.items.push(item)
            } else {
                blocks.push({ kind: "numbered", items: [item] })
            }
            continue
        }

        blocks.push({ kind: "paragraph", text: line })
    }

    return blocks
}

interface LegalContentProps {
    text: string
}

const LegalContent = ({ text }: LegalContentProps): ReactElement => {
    const blocks = parseLegalText(text)

    return (
        <div className="space-y-3 text-foreground dark:text-foreground leading-relaxed">
            {blocks.map((block, index) => {
                if (block.kind === "bullets") {
                    return (
                        <ul
                            key={index}
                            className="list-disc space-y-1 ps-6 marker:text-muted-foreground"
                        >
                            {block.items.map((item, itemIndex) => (
                                <li key={itemIndex}>{item}</li>
                            ))}
                        </ul>
                    )
                }

                if (block.kind === "numbered") {
                    return (
                        <ol
                            key={index}
                            className="list-decimal space-y-1 ps-6 marker:text-muted-foreground"
                        >
                            {block.items.map((item, itemIndex) => (
                                <li key={itemIndex}>{item}</li>
                            ))}
                        </ol>
                    )
                }

                const isLead = block.text.endsWith(":")
                return (
                    <p
                        key={index}
                        className={
                            isLead
                                ? "font-medium text-foreground"
                                : "text-foreground"
                        }
                    >
                        {block.text}
                    </p>
                )
            })}
        </div>
    )
}

export default LegalContent
