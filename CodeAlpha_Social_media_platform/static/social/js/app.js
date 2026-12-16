document.addEventListener("click", (event) => {
    const button = event.target.closest(".comment-toggle");
    if (button) {
        const comments = button.closest(".post-card").querySelector(".comments");
        const isOpen = comments.classList.contains("comments-open");
        comments.classList.toggle("comments-open", !isOpen);
        button.setAttribute("aria-expanded", String(!isOpen));
        if (!isOpen) comments.querySelector("input")?.focus();
        return;
    }

    const shareButton = event.target.closest(".share-button");
    if (shareButton) sharePost(shareButton);
});

document.addEventListener("keydown", (event) => {
    if (event.key !== "/" || event.ctrlKey || event.metaKey || event.altKey) return;
    const target = event.target;
    if (target instanceof HTMLElement && (target.isContentEditable || /INPUT|TEXTAREA|SELECT/.test(target.tagName))) return;
    event.preventDefault();
    document.querySelector("#global-search-input")?.focus();
});

async function sharePost(button) {
    const post = button.closest(".post-card");
    const shareUrl = new URL(window.location.href);
    shareUrl.hash = `post-${button.dataset.postId}`;
    const shareData = {
        title: `A post from ${post.querySelector(".post-author>a").textContent.trim()}`,
        text: post.querySelector(".post-content").innerText,
        url: shareUrl.href,
    };

    if (navigator.share) {
        try {
            await navigator.share(shareData);
        } catch (error) {
            if (error.name !== "AbortError") showToast("This post could not be shared.");
        }
        return;
    }

    try {
        await navigator.clipboard.writeText(shareUrl.href);
        showToast("Post link copied to clipboard.");
    } catch {
        showToast("Could not copy the post link. Try copying the page URL.");
    }
}

function showToast(message) {
    let toast = document.querySelector(".app-toast");
    if (!toast) {
        toast = document.createElement("div");
        toast.className = "app-toast";
        toast.setAttribute("role", "status");
        document.body.append(toast);
    }
    toast.textContent = message;
    toast.classList.add("visible");
    window.clearTimeout(showToast.timeoutId);
    showToast.timeoutId = window.setTimeout(() => toast.classList.remove("visible"), 2800);
}
