// "Use with AI": how to hand a field book to an AI assistant: its link alone
// (the page's text, worker/booktext.ts), in a chat app with the connector
// (worker/mcp.ts), or on the map page itself (src/agent.ts).

import { useState } from 'react';
import { Link } from 'react-router';
import { TOOLS as CONNECTOR_TOOLS } from '../../worker/mcp';
import { TOOLS as PAGE_TOOLS } from '../agenttools';
import { SOURCE } from '../toolspec';

/** A line of text to copy, with a button that copies it. */
function Copy({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // No clipboard here (an old browser, or the page isn't on https): the text is there to select.
    }
  }
  return (
    <div className="ai-copy">
      <code>{text}</code>
      <button className="btn small" onClick={copy} aria-label={label}>
        {copied ? 'Copied' : 'Copy'}
      </button>
    </div>
  );
}

const Ask = ({ children }: { children: string }) => <li>“{children}”</li>;

export function Ai() {
  const address = `${location.origin}/mcp`;
  const book = `${location.origin}/b/k3x9wq`;
  return (
    <div className="ai">
      <section className="ai-hero">
        <div>
          <p className="ai-kicker">Use with AI</p>
          <h1>Put an AI assistant on the job</h1>
          <p className="lede">
            OpenFieldView works with Gemini, ChatGPT, Claude and other AI assistants. Paste your field book's link into a chat and ask in plain words: what
            was shot today, how far it is between two points, what moved since yesterday. An assistant that works in your browser can drive the map as well.
          </p>
          <div className="hero-actions">
            <a className="btn primary big" href="#link">
              Paste the link
            </a>
            <a className="btn big" href="#chat">
              Add it to a chat app
            </a>
            <a className="btn big" href="#map">
              Use it on the map
            </a>
          </div>
        </div>
        <figure className="ai-talk" aria-label="An example conversation, with made-up data">
          <figcaption>An example, with made-up data</figcaption>
          <p className="ai-said you">Here is my field book: {book}. What changed since yesterday?</p>
          <div className="ai-said it">
            <p>Four points changed in Main St.job between March 14 and March 15:</p>
            <ul>
              <li>
                <b>2</b> moved 0.10 ft
              </li>
              <li>
                <b>4</b> was re-coded from TREE to OAK
              </li>
              <li>
                <b>3</b> was removed
              </li>
              <li>
                <b>5</b> is new (EP2)
              </li>
            </ul>
            <p>
              <span className="ai-link">See the changes on the map</span>
            </p>
          </div>
        </figure>
      </section>

      <section className="ai-ways">
        <article className="card" id="link">
          <p className="badge">Nothing to set up</p>
          <h2>Paste the link</h2>
          <p>
            Any assistant that can open a web page can read a field book from its link alone. Paste the address into the chat and ask. The page carries the
            book as text for the assistant: its days, files and points, and links that answer more, such as what changed on a day, every point with a code,
            or the distance between two points.
          </p>
          <h3>Then ask</h3>
          <ul className="ai-asks">
            <Ask>{`Read ${book} and tell me what was shot on the last day.`}</Ask>
            <Ask>List the control points in this field book with their coordinates.</Ask>
            <Ask>What changed in the job since yesterday?</Ask>
          </ul>
          <p className="muted small ai-other">
            If an assistant says it can't open the link, add the connector to it instead. For a field book with a view password, the page shows only its name
            until you give the assistant the password.
          </p>
        </article>

        <article className="card" id="chat">
          <p className="badge">Reads your field book</p>
          <h2>In a chat app</h2>
          <p>
            Add OpenFieldView to your assistant once, as a connector. After that, paste a field book's address into any chat and ask away. The assistant can
            list the book's days and files, look through the points, measure between them, tell you what changed between days and read the text files, all
            without opening the page.
          </p>
          <h3>The connector's address</h3>
          <Copy text={address} label="Copy the connector's address" />

          <h3>Claude</h3>
          <ol>
            <li>
              Open <b>Customize</b>, then <b>Connectors</b>.
            </li>
            <li>
              Choose <b>Add custom connector</b> and paste the address above.
            </li>
            <li>
              Press <b>Add</b>. There is nothing to sign in to.
            </li>
          </ol>
          <h3>ChatGPT</h3>
          <ol>
            <li>
              In <b>Settings</b>, under <b>Security and login</b>, turn on <b>Developer mode</b>.
            </li>
            <li>
              On the <b>Plugins</b> page press <b>+</b>, then <b>New Plugin</b>.
            </li>
            <li>
              Name it OpenFieldView, paste the address above as the <b>Server URL</b>, set <b>Authentication</b> to <b>No Auth</b> and press <b>Create</b>.
            </li>
          </ol>
          <p className="muted small ai-other">Any other assistant that takes the address of a remote MCP server works the same way.</p>

          <h3>Then ask</h3>
          <ul className="ai-asks">
            <Ask>{`Here is my field book: ${book}. What was shot on the last day?`}</Ask>
            <Ask>How far is it from point 101 to point 205, and in what direction?</Ask>
            <Ask>Which points moved since yesterday, and by how much?</Ask>
            <Ask>List every EP shot with its elevation, as a table.</Ask>
          </ul>
        </article>

        <article className="card" id="map">
          <p className="badge">Drives the map</p>
          <h2>On the map</h2>
          <p>
            An assistant that works in your browser gets its tools from the map page itself. It can find and measure points, move the map, switch the basemap
            and layers, draw a working area for the crew and save a plan, while you watch.
          </p>
          <h3>Claude in Chrome</h3>
          <ol>
            <li>
              Add <a href="https://claude.com/claude-in-chrome">Claude in Chrome</a> to your browser.
            </li>
            <li>
              Open a field book, or a file in the <a href="/viewer">viewer</a>.
            </li>
            <li>Open Claude's side panel and ask.</li>
          </ol>
          <h3>The Claude desktop app</h3>
          <p>The browser built into the Claude desktop app can open your field book too: ask Claude to go to its address and work the map from there.</p>
          <h3>Other browsers and assistants</h3>
          <p>
            Any assistant that can run a page's scripts can use the same tools, and browsers that offer a page's tools to their own assistant (WebMCP, which
            Chrome is trying out) are given them directly.
          </p>

          <h3>Then ask</h3>
          <ul className="ai-asks">
            <Ask>Zoom to point 105 and switch to the satellite map.</Ask>
            <Ask>Draw a polygon through points 1, 2, 3 and 4 and label it Working area.</Ask>
            <Ask>What is the area inside the fence line?</Ask>
            <Ask>Save an 11x17 plan of what is on the screen.</Ask>
          </ul>
        </article>
      </section>

      <section className="ai-know">
        <h2>Good to know</h2>
        <div className="features">
          <article>
            <h3>It can't change your field book</h3>
            <p>
              The connector only reads. On the map an assistant can look, measure, move the map, draw and save a plan. It can't upload, delete or change
              anything in a field book, and what it draws stays on your device until you save it yourself.
            </p>
          </article>
          <article>
            <h3>Passwords still count</h3>
            <p>
              A field book without a password can be read by anyone who has its address, and that includes an assistant. For one with a view password the
              assistant asks you for it. Being signed in to OpenFieldView gives it nothing extra.
            </p>
          </article>
          <article>
            <h3>Mind whose data it is</h3>
            <p>
              What an assistant reads from a field book goes to the company that runs the assistant, under your terms with them. Check with your client
              before you hand over their job.
            </p>
          </article>
          <article>
            <h3>It can read how the app works</h3>
            <p>
              OpenFieldView is open source, and both sets of tools tell your assistant where the code is. Ask how a ground distance is worked out or how
              a file is read, and it can look at <a href={SOURCE.repository}>the code on GitHub</a> instead of guessing.
            </p>
          </article>
          <article>
            <h3>Open the book once after uploading</h3>
            <p>
              An assistant reads a survey file's points from a table that your field book's page makes when you open it signed in. The connector handles
              files of up to about 12,000 points, and the page's text lists the first 2,000; on the map there is no limit.
            </p>
          </article>
        </div>
        <p className="muted small">AI apps move their menus around. The steps above were right in December 2026.</p>
      </section>

      <section className="ai-dev">
        <details>
          <summary>For developers</summary>
          <h3>The connector</h3>
          <p>
            <code>{address}</code> is a Model Context Protocol server over Streamable HTTP. It needs no sign-in, keeps no session and reads no cookies. It
            speaks protocol version 2026-07-28 (no handshake) and answers <code>initialize</code> for 2025-03-26 to 2025-11-25. Its tools:
          </p>
          <ul className="ai-tools">
            {CONNECTOR_TOOLS.map((t) => (
              <li key={t.name}>
                <code>{t.name}</code> {t.title}
              </li>
            ))}
          </ul>
          <h3>Plain links</h3>
          <p>
            A field book's page starts with the book as text, before the map's buttons, for anything that reads it without running it. The connector's tools
            also answer at plain addresses under the book's own, with JSON: <code>/b/&lt;code&gt;/tools</code> lists them, and{' '}
            <code>/b/&lt;code&gt;/tools/list_points?code=EP</code> runs one. A list is written with commas (<code>points=101,102</code>), and a value inside
            another with a dot (<code>near.point=101</code>).
          </p>
          <h3>The map page</h3>
          <p>
            On a field book's page and in the viewer, <code>window.openfieldview</code> has <code>help()</code>, <code>tools()</code> and{' '}
            <code>call(name, input)</code>. Where the browser has <code>document.modelContext</code> (WebMCP) the same tools are registered there. Adding{' '}
            <code>?point=NAME</code> to a field book's address opens it on that point. The tools:
          </p>
          <ul className="ai-tools">
            {PAGE_TOOLS.map((t) => (
              <li key={t.name}>
                <code>{t.name}</code> {t.title}
              </li>
            ))}
          </ul>
          <p>
            There is a summary for assistants at <a href="/llms.txt">/llms.txt</a>, and the code is{' '}
            <a href={SOURCE.repository}>on GitHub</a> under the Apache 2.0 license. Both sets of tools give an assistant that address.
          </p>
        </details>
      </section>

      <p>
        <Link to="/">Back to the start</Link>
      </p>
    </div>
  );
}
