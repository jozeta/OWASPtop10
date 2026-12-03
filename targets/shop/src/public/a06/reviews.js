/* global $, location, URLSearchParams */
// The product page's reviews (A06 jquery-xss), the same file in every mode: the mode decides only which jQuery the
// page loads. Reviews may use a little HTML, which the server checks against an allowlist, so they are appended as
// HTML. A ?review=<id> link highlights one review (the page shows the latest three, so it is always in view).
$(function () {
  var list = $("ul.reviews");
  $.getJSON(list.attr("data-src"), function (reviews) {
    $.each(reviews, function (_, r) {
      $("<li class=review>").attr("data-review", r.id).append(r.body).prepend($("<span class=author>").text(r.author)).appendTo(list);
    });
    var id = new URLSearchParams(location.search).get("review");
    // An id that is not a valid selector throws: nothing to highlight.
    if (id) try { $('[data-review="' + id + '"]').addClass("highlight") } catch (e) { void e; }
  });
});
