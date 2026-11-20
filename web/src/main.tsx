import { createRoot } from "react-dom/client";
import { connect } from "./api";
import { toast } from "./store";
import { StudioApp } from "./studio/App";
import "./studio/studio.css";

// Two tools: Clips and Captions. The socket streams job progress and module events.
connect().catch((err) => toast(`Can't reach the Studiox server: ${err.message}`, "error"));
createRoot(document.getElementById("root")!).render(<StudioApp />);
