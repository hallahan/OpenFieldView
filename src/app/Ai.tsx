// "Use with AI": how to hand a field book to an AI assistant: its link alone
// (the page's text, worker/booktext.ts), in a chat app with the connector
// (worker/mcp.ts), or on the map page itself (src/agent.ts); how Claude
// drafts a book's plan (src/export/draftbox.ts); and how an assistant adds AI
// layers to a book without touching its field data (worker/aitools.ts).

import { useState } from 'react';
import { Link } from 'react-router';
import { TOOLS as CONNECTOR_TOOLS } from '../../worker/mcp';
import { TOOLS as PAGE_TOOLS } from '../agenttools';
import { ASSISTANTS, connectorOf, rememberAdded } from '../aiopen';
import { SOURCE } from '../toolspec';
import { Icon } from './icons';

const claude = ASSISTANTS[0];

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
            OpenFieldView works with Claude, ChatGPT, Gemini and other AI assistants. Press <strong>Open in Claude</strong> on a field book and ask in plain
            words: what was shot today, how far it is between two points, what moved since yesterday. Give it the book's AI key and it can add to the book too: a record
            map placed on the ground, notes on the map, a corrected copy of the points, each kept apart from what was measured in the field. And Claude can
            draft your plan: tell it how the sheet should look, watch it change, and save it as a PDF, DXF or DWG.
          </p>
          <div className="hero-actions">
            <a className="btn primary big" href="#claude">
              Open it in Claude
            </a>
            <a className="btn big" href="#link">
              Paste the link
            </a>
            <a className="btn big" href="#chat">
              Add it to a chat app
            </a>
            <a className="btn big" href="#drafting">
              Let it draft the plan
            </a>
            <a className="btn big" href="#layers">
              Let it add layers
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

      <section className="ai-layers-show ai-claude" id="claude">
        <div className="ai-layers-words">
          <p className="ai-kicker">
            <img className="ai-app" src={claude.icon} alt="" width="20" height="20" /> Claude
          </p>
          <h2>One press opens the field book in Claude</h2>
          <p>
            Open a field book, press <strong>Share</strong>, and press <strong>Open in Claude</strong> under the QR code. Claude opens with a message about
            the book already typed in. Read it and press <strong>Send</strong>: Claude never sends a message on its own. The AI tab and{' '}
            <strong>Draft a plan</strong> have the same button.
          </p>
          <h3>On claude.ai and on your phone</h3>
          <p className="badge">One press, once</p>
          <ol>
            <li>
              <a className="btn primary" href={claude.connect(connectorOf(location.origin))} target="_blank" rel="noopener" onClick={() => rememberAdded(claude)}>
                Add OpenFieldView to Claude
              </a>{' '}
              opens Claude's <strong>Add custom connector</strong> box with OpenFieldView's name and address filled in. Press <strong>Add</strong>. There's
              nothing to sign in to.
            </li>
            <li>
              Back on the field book, press <strong>Open in Claude</strong>, then <strong>Send</strong>.
            </li>
            <li>
              The first time Claude asks to use OpenFieldView, press <strong>Always allow</strong>. The field book's map shows in the chat.
            </li>
          </ol>
          <p className="muted small">
            You only do this once: it stays on your Claude account, on the web, in the desktop app and in the phone app. Claude's free plan holds one
            connector like this. On a Team or Enterprise plan, an owner of your organization adds it for everyone. Skip it and the button still works:
            Claude reads the field book from its page, and tells you how to add the map.
          </p>
          <h3>In the Claude desktop app, beside Claude's browser</h3>
          <p className="badge">Nothing to set up</p>
          <ol>
            <li>
              On a computer, press <strong>Open it in Cowork</strong> under the button, once. From then on, <strong>Open in Claude</strong> opens Cowork in
              the Claude desktop app, with the message typed in. The first time, your browser asks whether it may open Claude: say yes.
            </li>
            <li>
              Press <strong>Send</strong>. Claude opens the field book in its own browser, beside the chat, and works the map with you: it finds and measures
              points, switches layers, and drafts the plan right on the sheet.
            </li>
          </ol>
          <p className="muted small">
            Cowork and its browser come with Claude's paid plans. A chat in the app has no browser, so the button opens Cowork. To go back, press{' '}
            <strong>Open a Claude chat instead</strong> under the button. No app yet? <a href="https://claude.com/download">Get Claude for Windows, Mac or
            Linux</a>.
          </p>
        </div>
        <div className="ai-layers-side">
          <figure className="shot">
            <img src="/docs/claude-share.jpg" alt="Share on a field book: the link, the QR code, and under it the Open in Claude button, with where it opens and the one-press setup under the button" loading="lazy" />
            <figcaption>Share on a field book: Open in Claude is under the QR code.</figcaption>
          </figure>
          <ul className="ai-layers-facts">
            <li>
              <strong>Where it opens.</strong> A new Claude chat on claude.ai, or Claude's app on a phone. On a computer, the line under the button switches it
              to Cowork in the Claude desktop app and back, and the device remembers.
            </li>
            <li>
              <strong>The message.</strong> It says how to reach the book from wherever the chat is: Claude's browser in Cowork, the connector in a chat, or
              the page's own text when there is neither.
            </li>
            <li>
              <strong>Draft with Claude.</strong> In Cowork, Claude drafts on the sheet in its browser and saves it in the book with the book's AI key. In a
              chat the connector does the same. Neither needs any JSON pasted.
            </li>
          </ul>
        </div>
      </section>

      <section className="ai-layers-show ai-drafting-show" id="drafting">
        <div className="ai-layers-words">
          <p className="ai-kicker">
            <Icon name="ai" /> Draft with AI
          </p>
          <h2>Tell Claude how to draft the plan</h2>
          <p>
            <strong>Draft a plan</strong> shows the sheet as it will be saved. Under it, say how you want it drafted and press{' '}
            <strong>Draft it with Claude</strong>: line weights and line types by code, symbols, label sizes, the sheet turned to run along the road, leaders
            to what you found, bearings and distances, a block of notes, a legend. Claude writes the drafting, the sheet on your screen changes, and you tell
            it what to fix until the plan is right. Then save it as a PDF, a DXF or a DWG.
          </p>
          <p className="ai-rule">
            <strong>The drafting never changes your survey data.</strong> It only says how the plan draws it. It is kept in the field book as an AI layer,
            listed item by item with an ✕ on each, with Undo for the last change, and the owner can remove it.
          </p>
          <ol>
            <li>
              Open the field book, press <strong>Draft a plan</strong> and write what you want in the <strong>Draft with AI</strong> box.
            </li>
            <li>
              Press <strong>Draft it with Claude</strong>. Claude opens with your words, the book and its AI key. In a chat it uses OpenFieldView's
              connector; in Cowork, in the Claude desktop app, it opens the sheet in its browser beside the chat. Either way it reads the job's codes, writes
              the drafting and checks that every note and leader lands on the sheet.
            </li>
            <li>Watch the sheet change on the card, and keep talking to Claude until it reads right.</li>
          </ol>
          <ul className="ai-asks">
            <Ask>Edge of pavement heavier, fence dashed, control as a circle with a cross in red, and a legend in the bottom right.</Ask>
            <Ask>Turn the sheet so CP1 to CP2 runs across, and put the bearing and distance on it.</Ask>
            <Ask>Add a leader to point 104: FD 3/4" IP, LS 4567. And general notes for the basis of bearings and the datum.</Ask>
          </ul>
        </div>
        <div className="ai-layers-side">
          <figure className="shot">
            <img src="/docs/ai-drafting.jpg" alt="A plan of a wharf drafted by Claude: red control points with leaders, the bearing and distance from point 1 to point 2, the wall heavy and the riprap dashed, a notes block and a legend. Beside it, Draft with AI from the Draft a plan card: what Claude did, the drafting item by item, the next request typed in, and the Draft it with Claude button" loading="lazy" />
            <figcaption>Simulated data. Left, the sheet as it will be saved; right, Draft with AI, under it on the Draft a plan card.</figcaption>
          </figure>
          <ul className="ai-layers-facts">
            <li>
              <strong>What it can set.</strong> The sheet, scale and turn; per code, layer or point: color, weight, line type, symbol, labels and text size;
              notes, leaders, lines with text, bearings and distances; a numbered notes block and a legend in any corner.
            </li>
            <li>
              <strong>PDF, DXF and DWG alike.</strong> The CAD files get the same weights and line types, symbols as blocks, and the notes, leaders and
              legend on layers of their own, in model space and on the sheet's layout.
            </li>
            <li>
              <strong>The last resort.</strong> With neither Claude's browser nor the connector, Claude answers with the drafting as text to paste into
              the card. That is also how it works in the Viewer, where the file never leaves your device. The format is at{' '}
              <a href="/ai/drafting.txt">/ai/drafting.txt</a>.
            </li>
          </ul>
          <p className="muted small">
            <Link to="/docs#draft-with-ai">More about Draft with AI in the docs</Link>
          </p>
        </div>
      </section>

      <section className="ai-layers-show" id="layers">
        <div className="ai-layers-words">
          <p className="ai-kicker">
            <Icon name="ai" /> AI layers
          </p>
          <h2>Let an assistant add to the field book</h2>
          <p>
            Ask your assistant to place a record map on the ground from its corners, mark where to search for a missing monument, or fix the codes the crew
            fat-fingered. What it makes lands in the field book as an <strong>AI layer</strong>, drawn on the map with the violet AI mark, listed on the
            book's <strong>AI</strong> tab with notes on what it did and what it used, and packed in the zip in a folder of its own.
          </p>
          <p className="ai-rule">
            <strong>The rule: an assistant can never change your survey data.</strong> It has no way to edit, replace or delete a field file. When it
            "fixes" a point, the fix goes into an <strong>AI copy</strong> of the points with every change listed beside the original value, and the file
            the crew uploaded stays exactly as it was.
          </p>
          <ol>
            <li>
              Open your field book and its <strong>AI</strong> tab, and press <strong>Make an AI key</strong>. The key lets an assistant add and remove AI
              layers in this one book, and nothing else.
            </li>
            <li>
              Press <strong>Open in Claude</strong>. Claude opens with a message that introduces the book and carries the key, ready to send. For another
              assistant, copy the message under <strong>The key and the message</strong> and paste it in.
            </li>
            <li>Ask. The layer shows up on the open map within a few seconds, and the assistant gives you a link to it.</li>
          </ol>
          <ul className="ai-asks">
            <Ask>Place “RM 123 sheet 2.png” from this field book on the ground. I've attached it: its lot corners are points 9, 10, 11 and 4.</Ask>
            <Ask>Mark where to search for the two corners we didn't find, from the record map's bearings and distances.</Ask>
            <Ask>Points 137 and 145 are coded EP but the notes say they're fence corners. Fix them.</Ask>
          </ul>
        </div>
        <div className="ai-layers-side">
          <figure className="shot">
            <img src="/docs/ai-layers.jpg" alt="A field book's AI tab beside the map: a subdivision map placed on the ground, and a point tapped to show the code in the field data, GDN, beside the AI copy's, GND, with the reason" loading="lazy" />
            <figcaption>Simulated data. Everything an assistant added is listed on the AI tab and drawn with the violet mark.</figcaption>
          </figure>
          <ul className="ai-layers-facts">
            <li>
              <strong>Three kinds.</strong> Shapes and notes on the map, an image placed on the ground (a record map, a plan sheet, an orthophoto), and an AI
              copy of a survey file's points with changes.
            </li>
            <li>
              <strong>Pictures go in the book first.</strong> A chat app can't hand a big picture to the connector. Add the picture to the field book as a
              PNG or JPEG (save a PDF page as an image), attach it to the chat as well so the assistant can see it, and say which points its corners or
              monuments are. The assistant reports how far off each one lands; a placement is only as good as those. It can also take a picture from a
              public web address.
            </li>
            <li>
              <strong>One button takes them away.</strong> On the AI tab the owner can remove every AI layer of the day being shown, for when the book has
              to hold field data only. Each layer has its own Delete and Download too.
            </li>
            <li>
              <strong>The key is yours to turn off.</strong> Anyone holding it can add and remove AI layers in that book and read it, view password or not.
              Turn it off on the AI tab when the work is done.
            </li>
          </ul>
          <p className="muted small">
            <Link to="/docs#ai-layers">More about AI layers in the docs</Link>
          </p>
        </div>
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
          <p>
            The quickest way in is from the field book itself: <strong>Share</strong> has an <strong>Open in Claude</strong> button under the QR code. One
            press opens Claude with a message that introduces the book.
          </p>
          <h3>The connector's address</h3>
          <Copy text={address} label="Copy the connector's address" />

          <h3>
            Claude <span className="ai-rec">Recommended</span>
          </h3>
          <p className="muted small ai-why">Takes the connector on every plan, the free one included, and fills in the message from the button.</p>
          <p>
            <a className="btn primary" href={claude.connect(connectorOf(location.origin))} target="_blank" rel="noopener" onClick={() => rememberAdded(claude)}>
              Add OpenFieldView to Claude
            </a>{' '}
            and press <b>Add</b> in the box Claude opens. <a href="#claude">The steps, with pictures</a>.
          </p>
          <p className="muted small">
            Or by hand: open <b>Customize</b>, then <b>Connectors</b>, choose <b>Add custom connector</b>, paste the address above and press <b>Add</b>.
          </p>
          <h3>ChatGPT</h3>
          <p className="muted small ai-why">On ChatGPT's paid plans.</p>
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
          <h3>Gemini</h3>
          <p className="muted small ai-why">For personal Google accounts, in English for now. Set it up on a computer; after that it works on the phone too.</p>
          <ol>
            <li>
              At gemini.google.com open <b>Settings</b>, then <b>Connected apps</b>.
            </li>
            <li>
              Under <b>Custom apps</b> choose <b>Add a custom app</b>.
            </li>
            <li>Paste the address above and go on to the end.</li>
          </ol>
          <h3>Microsoft Copilot and others</h3>
          <p>
            Copilot takes a connector from your IT department, who add it for everyone in Copilot Studio: <b>Tools</b>, <b>Add a tool</b>, <b>New tool</b>,{' '}
            <b>Model Context Protocol</b>, with the address above and no authentication. Until they do, paste a field book's link into Copilot and it reads
            the page. Grok and any other assistant that takes the address of a remote MCP server work the same way as the three above.
          </p>
          <h3>The map, in the chat</h3>
          <p>
            Apps that show a connector's own windows, Claude and ChatGPT among them, put the field book's map in the conversation when the assistant opens
            the book or adds to it: field points and AI layers apart, a tap on either for its details, and a button to the full map. Gemini doesn't show
            these windows yet, so there the assistant gives you a link to the map instead.
          </p>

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
          <h3>The Claude desktop app</h3>
          <p>
            Switched to <strong>Open it in Cowork</strong>, the button opens Cowork in the Claude desktop app, and Claude opens the field book in its own
            browser beside the chat (on Claude's paid plans). <a href="#claude">How</a>.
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
            <h3>It can't change your field data</h3>
            <p>
              Without the book's AI key the connector only reads. With it, an assistant can add AI layers and take them away, and that is all: no tool
              uploads, replaces, changes or deletes a field file. On the map an assistant can look, measure, move the map, draw and save a plan, and what
              it draws stays on your device until you save it yourself.
            </p>
          </article>
          <article>
            <h3>Passwords still count</h3>
            <p>
              A field book without a password can be read by anyone who has its address, and that includes an assistant. For one with a view password the
              assistant asks you for it, unless it has the book's AI key, which opens the book as well. Being signed in to OpenFieldView gives it nothing
              extra.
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
        <p className="muted small">
          Claude, and its icon on the button that opens it, are trademarks of Anthropic. ChatGPT, Gemini and Copilot are trademarks of OpenAI, Google and
          Microsoft. OpenFieldView is not affiliated with or endorsed by any of them.
        </p>
      </section>

      <section className="ai-dev">
        <details>
          <summary>For developers</summary>
          <h3>The connector</h3>
          <p>
            <code>{address}</code> is a Model Context Protocol server over Streamable HTTP. It needs no sign-in, keeps no session and reads no cookies. It
            speaks protocol version 2026-07-28 (no handshake) and answers <code>initialize</code> for 2025-03-26 to 2025-11-25. The tools that add or
            delete an AI layer take the book's AI key as <code>key</code>; an app can send it with every request instead, as{' '}
            <code>Authorization: Bearer</code> or <code>?key=</code> on the address. Its tools:
          </p>
          <ul className="ai-tools">
            {CONNECTOR_TOOLS.filter((t) => t.name !== 'map_data').map((t) => (
              <li key={t.name}>
                <code>{t.name}</code> {t.title}
              </li>
            ))}
          </ul>
          <h3>Open in Claude</h3>
          <p>
            The button is a plain link: <code>https://claude.ai/new?q=</code> with the message, or <code>claude://cowork/new?q=</code> for Cowork in the
            desktop app. The one-time setup is Claude's install link, <code>https://claude.ai/customize/connectors?modal=add-custom-connector</code> with{' '}
            <code>connectorName</code> and <code>connectorUrl</code>.
          </p>
          <h3>AI layers</h3>
          <p>
            A layer is GeoJSON (longitude and latitude, or northings and eastings on a survey file's grid), an image (PNG, JPEG or WebP, up to 25 MB,
            placed by its corners or by spots tied to point names, with the misfit at each spot given back), or a copy of a survey file's points with edits.
            An image comes from a public address, from a picture already in the book, or by <code>PUT</code> to a one-time address the tool gives, good
            for an hour. A PDF has to be turned into an image first. A book holds up to 100 AI layers, and they count toward the owner's storage. None of
            the tools that add or delete answers at a plain link.
          </p>
          <h3>The map window</h3>
          <p>
            The connector offers one MCP Apps page, <code>ui://openfieldview/field-book-map.html</code>, named on <code>get_field_book</code> and on the
            tools that add a layer. Apps that support the <code>io.modelcontextprotocol/ui</code> extension show it beside the tool's answer. It draws the
            book's points and AI layers from the app-only tool <code>map_data</code>.
          </p>
          <h3>Coding agents</h3>
          <p>
            Claude Code: <code>claude mcp add --transport http openfieldview {address}</code>. Gemini CLI: an entry under <code>mcpServers</code> in its
            settings with <code>httpUrl</code> set to the address. An agent with a shell can send an image straight to the one-time address, so a PDF on
            your disk can go from page to placed layer in one ask.
          </p>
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
            <code>call(name, input)</code>. In a field book, <code>connector(name, input)</code> runs the connector's tools from the page, the ones that add
            to the book with its AI key included, and <code>connectorTools()</code> lists them: an assistant at work in the browser needs no connector in
            its app. Where the browser has <code>document.modelContext</code> (WebMCP) the same tools are registered there. Adding{' '}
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
