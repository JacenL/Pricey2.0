import { fullName, hasVersions, onlyVersion, versionName } from "../answer";
import { OTHER, type Event, type Step } from "../state";
import { priceTag, type Line } from "@/price/tag";
import { Heading } from "./paper";

type Known = Extract<Step, { name: "known" }>;
type Send = (event: Event) => void;

const LAST_KNOWN = "last known price";
const asChoice = (name: string) => name.charAt(0).toUpperCase() + name.slice(1);
/** "new", "used, 45 days old" or "last known price, used" */
const stateOf = ({ condition, age }: Line) => (age === LAST_KNOWN ? `${LAST_KNOWN}, ${condition}` : age ? `${condition}, ${age}` : condition);

/** The name and what one costs today. The new price comes first when there is one (SPEC.md, "The price on the box"). */
export function Tag({ step, send }: { step: Known; send: Send }) {
  const { item, today, version, details } = step;
  const { lines, dependsOn } = version === OTHER ? { lines: [], dependsOn: null } : priceTag(item.versions, today, version ?? undefined);
  const [main] = lines;
  const only = version === null ? (main?.onlyFor ?? onlyVersion(item)) : null;
  return (
    <>
      <Heading name>{fullName(item)}</Heading>
      {main ? (
        <button type="button" className="price" aria-expanded={details} aria-controls="details" onClick={() => send({ type: "details", open: !details })}>
          <span className="amount">{main.amount}</span>{" "}
          <span className="state">{stateOf(main)}</span>{" "}
          <span className="more">{details ? "Hide the details" : "Details and sources"}</span>
        </button>
      ) : <p>We have no price for your version yet.</p>}
      {dependsOn && <p>{dependsOn}</p>}
      {only && <p>{only}</p>}
      {hasVersions(item) && (
        <div className="pick">
          <label htmlFor="version">Your version</label>
          <select id="version" value={version ?? ""} onChange={({ target }) => send({ type: "version", id: target.value || null })}>
            <option value="">Not sure</option>
            {item.versions.map((one) => <option key={one.id} value={one.id}>{asChoice(versionName(one))}</option>)}
            <option value={OTHER}>A different one</option>
          </select>
        </div>
      )}
      <div id="details" className="details" hidden={!details || !main}>
        {lines.map((line) => (
          <section key={line.condition}>
            <h3>{line.condition === "new" ? "New" : "Used"}: {line.amount}</h3>
            {line.age && <p>{line.age === LAST_KNOWN ? "Last known price" : line.age}</p>}
            {line.onlyFor && <p>{line.onlyFor}</p>}
            <ul>
              {line.sources.map(({ name, url, credit, checked }) => (
                <li key={url}>
                  <a href={url} target="_blank" rel="noopener noreferrer">{name}</a>
                  <p className="quiet">Checked {checked}{credit && <><br />{credit}</>}</p>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </>
  );
}
