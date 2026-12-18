const params = new URLSearchParams(window.location.search);
const card = document.getElementById("card");
if (params.get("hidden") === "1") {
  card.textContent = "Hidden";
  card.classList.add("dim");
} else {
  card.textContent = params.get("n") || "";
}
