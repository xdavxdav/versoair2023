// Hook for managing social feed
// Location: client/src/hooks/use-social-feed.ts

import { useQuery, useQueryClient, useMutation } from "@tanstack/react-query";
import { useState, useCallback } from "react";
import { authenticatedFetch } from "@/lib/auth";
import { locationQueryString, type LocationFilter } from "@/hooks/use-feed-location";

interface PostData {
  id: number;
  authorId: number;
  content: string;
  imageUrls?: string[];
  videoUrl?: string;
  allowMediaDownload?: boolean;
  tags?: string[];
  likeCount: number;
  commentCount: number;
  shareCount: number;
  engagementScore: number;
  isTrending: boolean;
  createdAt: Date;
  location?: {
    city: string | null;
    neighbourhood: string | null;
    countryCode: string | null;
  } | null;
  author?: {
    id: number;
    displayName: string;
    profession?: string;
    profileImageUrl?: string;
    verifiedBadge: boolean;
    premiumMember: boolean;
  };
}

interface FeedResponse {
  success: boolean;
  data: PostData[];
  pagination: {
    page: number;
    limit: number;
    total: number;
  };
}

const EMPTY_POSTS: PostData[] = [];

export const useSocialFeed = (
  initialPage: number = 1,
  limit: number = 10,
  sort: "recent" | "trending" = "recent",
  postType?: string,
  search?: string,
  location?: LocationFilter,
  feedScope: "all" | "following" = "all",
) => {
  const [page, setPage] = useState(initialPage);
  const queryClient = useQueryClient();

  // Fetch posts
  const {
    data: feedData,
    isLoading,
    isError,
    error,
  } = useQuery({
    queryKey: ["socialFeed", page, limit, sort, postType, search, location, feedScope],
    queryFn: async () => {
      const params = new URLSearchParams({
        page: String(page),
        limit: String(limit),
        sort,
      });
      if (postType) params.set("postType", postType);
      if (search) params.set("q", search);
      if (location) {
        new URLSearchParams(locationQueryString(location)).forEach((v, k) =>
          params.set(k, v),
        );
      }
      if (feedScope === "following") {
        const response = await authenticatedFetch(
          `/api/social/posts/following?${params.toString()}`,
        );
        if (!response.ok) throw new Error("Failed to fetch following feed");
        return (await response.json()) as FeedResponse;
      }
      const response = await fetch(`/api/social/posts?${params.toString()}`);
      if (!response.ok) throw new Error("Failed to fetch feed");
      return (await response.json()) as FeedResponse;
    },
    staleTime: 30000, // 30 seconds
    gcTime: 5 * 60 * 1000, // 5 minutes
  });

  // Like / react to post mutation
  const likePostMutation = useMutation({
    mutationFn: async ({
      postId,
      reactionType = "like",
    }: {
      postId: number;
      userId?: number;
      reactionType?: string;
    }) => {
      const response = await authenticatedFetch(
        `/api/social/posts/${postId}/like`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ reactionType }),
        },
      );
      if (!response.ok) throw new Error("Failed to like post");
      return response.json();
    },
    onSuccess: (data) => {
      // Invalidate feed to refresh counts
      queryClient.invalidateQueries({ queryKey: ["socialFeed"] });
    },
  });

  // Unlike post mutation
  const unlikePostMutation = useMutation({
    mutationFn: async ({ postId }: { postId: number; userId?: number }) => {
      const response = await authenticatedFetch(
        `/api/social/posts/${postId}/like`,
        {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
        },
      );
      if (!response.ok) throw new Error("Failed to unlike post");
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["socialFeed"] });
    },
  });

  // Create post mutation
  const createPostMutation = useMutation({
    mutationFn: async (postData: {
      authorId?: number;
      content: string;
      imageUrls?: string[];
      videoUrl?: string;
      allowMediaDownload?: boolean;
      tags?: string[];
      postType?: string;
      location?: LocationFilter;
    }) => {
      const response = await authenticatedFetch("/api/social/posts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(postData),
      });
      if (!response.ok) throw new Error("Failed to create post");
      return response.json();
    },
    onSuccess: () => {
      // Reset to page 1 to show new post
      setPage(1);
      queryClient.invalidateQueries({ queryKey: ["socialFeed"] });
    },
  });

  // Handle infinite scroll
  const handleLoadMore = useCallback(() => {
    setPage((prev) => prev + 1);
  }, []);

  const posts = feedData?.data ?? EMPTY_POSTS;

  return {
    posts,
    isLoading,
    isError,
    error,
    page,
    setPage,
    hasNextPage:
      posts.length === limit &&
      (feedData?.pagination.total
        ? page * limit < feedData.pagination.total
        : false),
    loadMore: handleLoadMore,
    likePost: likePostMutation.mutate,
    unlikePost: unlikePostMutation.mutate,
    createPost: createPostMutation.mutate,
    isCreatingPost: createPostMutation.isPending,
  };
};
