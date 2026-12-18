/** The main process passes the monitor number as ?n=1. */
const params = new URLSearchParams(window.location.search);
document.getElementById("number").textContent = params.get("n") || "?";
