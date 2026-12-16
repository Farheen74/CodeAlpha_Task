document.addEventListener("DOMContentLoaded", () => {
    document.querySelectorAll(".message").forEach((message) => {
        window.setTimeout(() => {
            message.classList.add("message-dismissed");
        }, 4500);
    });
});
