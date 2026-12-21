// Runs only in browsers that are too old for JavaScript modules, so the page never stays blank.
(function () {
  var el = document.getElementById('laadtekst');
  if (el) el.textContent = 'Deze browser is te oud voor de voorraadtelling. Werk je telefoon bij of gebruik een andere browser.';
})();
