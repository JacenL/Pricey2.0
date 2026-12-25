"use client";

import { useRef, useState } from "react";
import { startClient, type Client } from "../../phone-check/client";
import { measure, report, TEST_SECONDS } from "../../phone-check/run";

type Step = "start" | "loading" | "ready" | "testing" | "done" | "failed";

export default function PhoneCheck() {
  const video = useRef<HTMLVideoElement>(null);
  const started = useRef<{ client: Client; workerError?: string }>(undefined);
  const [step, setStep] = useState<Step>("start");
  const [text, setText] = useState("");

  function fail(error: unknown) {
    setStep("failed");
    setText(`It stopped: ${error instanceof Error ? error.message : String(error)}\n${navigator.userAgent}`);
  }

  async function load() {
    setStep("loading");
    try {
      started.current = await startClient((megabytes) => setText(`Loading: ${megabytes.toFixed(0)} of 50 MB`));
      setText("Loaded. Point the camera at a few things on a desk, then start.");
      setStep("ready");
    } catch (error) {
      fail(error);
    }
  }

  async function test() {
    const engine = started.current;
    const view = video.current;
    if (!engine || !view) return;
    setStep("testing");
    let stream: MediaStream | undefined;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: "environment", width: { ideal: 1280 } } });
      view.srcObject = stream;
      await view.play();
      const measured = await measure(engine.client, view, (left) => setText(`${left} seconds left. Move the phone slowly.`));
      setText(report(engine.client, engine.workerError, measured, navigator.userAgent));
      setStep("done");
    } catch (error) {
      fail(error);
    } finally {
      stream?.getTracks().forEach((track) => track.stop());
      view.srcObject = null;
    }
  }

  return (
    <main>
      <h1>Phone check</h1>
      <p>This measures how fast your phone finds and recognises things. Nothing the camera sees leaves the phone.</p>
      {step === "start" && <button onClick={load}>Load the models (about 55 MB, use Wi-Fi)</button>}
      {(step === "ready" || step === "done") && <button onClick={test}>Start the {TEST_SECONDS} second test</button>}
      <video ref={video} muted playsInline hidden={step !== "testing"} style={{ width: "100%" }} />
      <pre role="status" style={{ whiteSpace: "pre-wrap" }}>{text}</pre>
      {step === "done" && <button onClick={() => navigator.clipboard.writeText(text).catch(fail)}>Copy the results</button>}
    </main>
  );
}
